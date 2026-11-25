import { describe, expect, it } from 'vitest';
import { createFakeCacheStorage } from './fakeCacheStorage.js';
import type { FakeCacheStorage } from './fakeCacheStorage.js';
import { createShareInbox, SHARE_CACHE_NAME } from './shareInbox.js';
import type { ShareInbox } from './shareInbox.js';

const BASE_URL = 'https://ether.test/ether-web-app/';
const TAKEN = Date.parse('2026-11-23T08:00:00Z');

function file(name: string, content: string, type: string = 'image/jpeg', lastModified: number = TAKEN): File {
    return new File([content], name, { type, lastModified });
}

function setup(options: { now?: () => number } = {}): { caches: FakeCacheStorage; inbox: ShareInbox } {
    const caches = createFakeCacheStorage();
    let nextId = 1;
    const inbox = createShareInbox({
        caches,
        baseUrl: BASE_URL,
        now: options.now ?? (() => 1000),
        randomId: () => `id-${nextId++}`,
    });

    return { caches, inbox };
}

describe('the share inbox', () => {
    it('keeps a share’s files with their name, type, size and dates, in the order they came', async () => {
        // Arrange
        const { inbox } = setup({ now: () => 5000 });

        // Act
        const added = await inbox.addAsync([
            file('IMG_0001.jpg', 'first'),
            file('Διακοπές 2026.mov', 'second!', 'video/quicktime'),
        ]);
        const listed = await inbox.listAsync();

        // Assert
        expect(listed).toEqual([
            { id: 'id-1', name: 'IMG_0001.jpg', type: 'image/jpeg', size: 5, lastModified: TAKEN, sharedAt: 5000 },
            {
                id: 'id-2',
                name: 'Διακοπές 2026.mov',
                type: 'video/quicktime',
                size: 7,
                lastModified: TAKEN,
                sharedAt: 5000,
            },
        ]);
        expect(added).toEqual(listed);
    });

    it('lists the oldest share first', async () => {
        // Arrange
        let time = 9000;
        const { inbox } = setup({ now: () => time });
        await inbox.addAsync([file('later.txt', 'b', 'text/plain')]);
        time = 2000;
        await inbox.addAsync([file('earlier-1.txt', 'a', 'text/plain'), file('earlier-2.txt', 'a', 'text/plain')]);

        // Act
        const names = (await inbox.listAsync()).map(item => item.name);

        // Assert
        expect(names).toEqual(['earlier-1.txt', 'earlier-2.txt', 'later.txt']);
    });

    it('reads a file back with the same bytes, name, type and modified date', async () => {
        // Arrange
        const { inbox } = setup();
        const [stored] = await inbox.addAsync([file('notes.txt', 'shared bytes', 'text/plain', 123_000)]);

        // Act
        const read = await inbox.readAsync(stored?.id ?? '');

        // Assert
        expect(read?.name).toBe('notes.txt');
        expect(read?.type).toBe('text/plain');
        expect(read?.lastModified).toBe(123_000);
        expect(await read?.text()).toBe('shared bytes');
    });

    it('keeps a file without a type as it came, and an empty file too', async () => {
        // Arrange
        const { inbox } = setup();
        const [stored] = await inbox.addAsync([file('README', '', '')]);

        // Act
        const read = await inbox.readAsync(stored?.id ?? '');

        // Assert
        expect(stored).toMatchObject({ name: 'README', type: '', size: 0 });
        expect(read?.type).toBe('');
        expect(read?.size).toBe(0);
    });

    it('is read by another instance, as the page reads what the service worker stored', async () => {
        // Arrange
        const { caches, inbox } = setup();
        await inbox.addAsync([file('photo.jpg', 'pixels')]);
        const page = createShareInbox({ caches, baseUrl: 'https://ether.test/ether-web-app/index.html' });

        // Act
        const listed = await page.listAsync();
        const read = await page.readAsync(listed[0]?.id ?? '');

        // Assert
        expect(listed.map(item => item.name)).toEqual(['photo.jpg']);
        expect(await read?.text()).toBe('pixels');
    });

    it('uses a cache of its own, outside the names the service worker cleans up', async () => {
        // Arrange
        const { caches, inbox } = setup();

        // Act
        await inbox.addAsync([file('photo.jpg', 'pixels')]);

        // Assert
        expect(caches.names).toEqual([SHARE_CACHE_NAME]);
        expect(SHARE_CACHE_NAME.startsWith('ether-')).toBe(false);
        expect(caches.urls(SHARE_CACHE_NAME)).toEqual(['https://ether.test/ether-web-app/shared/id-1']);
    });

    it('leaves nothing behind when one file of a share can’t be stored', async () => {
        // Arrange
        const { caches, inbox } = setup();
        caches.failPutNumber = 2;

        // Act
        const outcome = await inbox.addAsync([file('a.jpg', 'a'), file('b.jpg', 'b'), file('c.jpg', 'c')])
            .then(() => 'stored', (error: unknown) => (error as Error).name);

        // Assert
        expect(outcome).toBe('QuotaExceededError');
        expect(await inbox.listAsync()).toEqual([]);
    });

    it('removes the named files and keeps the others', async () => {
        // Arrange
        const { inbox } = setup();
        await inbox.addAsync([file('a.jpg', 'a'), file('b.jpg', 'b'), file('c.jpg', 'c')]);

        // Act
        await inbox.removeAsync(['id-1', 'id-3', 'id-unknown']);

        // Assert
        expect((await inbox.listAsync()).map(item => item.name)).toEqual(['b.jpg']);
        expect(await inbox.readAsync('id-1')).toBeUndefined();
    });

    it('deletes the whole cache on clear', async () => {
        // Arrange
        const { caches, inbox } = setup();
        await inbox.addAsync([file('a.jpg', 'a')]);

        // Act
        await inbox.clearAsync();

        // Assert
        expect(caches.names).toEqual([]);
        expect(await inbox.listAsync()).toEqual([]);
    });

    it('creates no cache by looking for files that were never shared', async () => {
        // Arrange
        const { caches, inbox } = setup();

        // Act
        const listed = await inbox.listAsync();
        const read = await inbox.readAsync('id-1');
        await inbox.removeAsync(['id-1']);

        // Assert
        expect(listed).toEqual([]);
        expect(read).toBeUndefined();
        expect(caches.names).toEqual([]);
    });

    it('skips an entry it didn’t write', async () => {
        // Arrange
        const { caches, inbox } = setup();
        await inbox.addAsync([file('a.jpg', 'a')]);
        const cache = await caches.open(SHARE_CACHE_NAME);
        await cache.put('https://ether.test/ether-web-app/shared/stray', new Response('stray'));
        await cache.put('https://ether.test/ether-web-app/elsewhere', new Response('stray'));

        // Act
        const listed = await inbox.listAsync();

        // Assert
        expect(listed.map(item => item.name)).toEqual(['a.jpg']);
        expect(await inbox.readAsync('stray')).toBeUndefined();
    });

    it('is empty and takes nothing where the page has no cache storage', async () => {
        // Arrange
        const inbox = createShareInbox({ caches: undefined, baseUrl: BASE_URL });

        // Act
        const listed = await inbox.listAsync();
        const outcome = await inbox.addAsync([file('a.jpg', 'a')]).then(() => 'stored', () => 'refused');
        await inbox.removeAsync(['id-1']);
        await inbox.clearAsync();

        // Assert
        expect(listed).toEqual([]);
        expect(outcome).toBe('refused');
        expect(await inbox.readAsync('id-1')).toBeUndefined();
    });
});
