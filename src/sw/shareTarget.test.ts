import { describe, expect, it } from 'vitest';
import { createFakeCacheStorage } from '../core/fakeCacheStorage.js';
import type { FakeCacheStorage } from '../core/fakeCacheStorage.js';
import { createShareInbox, SHARE_CACHE_NAME } from '../core/shareInbox.js';
import type { ShareInbox } from '../core/shareInbox.js';
import { handleShareAsync, isShareRequest, SHARE_ACTION, shareLaunchUrl } from './shareTarget.js';
import type { ShareTargetEnvironment } from './shareTarget.js';

// The site lives under a sub-path on GitHub Pages, so every address here does too.
const SCOPE = 'https://ether.test/ether-web-app/';
const SHARE_URL = `${SCOPE}${SHARE_ACTION}`;

type Part = readonly [name: string, value: File | string];

function file(name: string, content: string, type: string = 'image/jpeg'): File {
    return new File([content], name, { type, lastModified: Date.parse('2026-11-23T08:00:00Z') });
}

// The multipart POST the share sheet makes, as the browser hands it to the worker.
function shareRequest(parts: readonly Part[], url: string = SHARE_URL): Request {
    const form = new FormData();
    for (const [name, value] of parts) {
        form.append(name, value);
    }

    return new Request(url, { method: 'POST', body: form });
}

interface Setup {
    readonly caches: FakeCacheStorage;
    readonly inbox: ShareInbox;
    readonly environment: ShareTargetEnvironment;
    readonly notices: { count: number };
}

function setup(options: { notifyAsync?: () => Promise<void> } = {}): Setup {
    const caches = createFakeCacheStorage();
    const inbox = createShareInbox({ caches, baseUrl: SCOPE, now: () => 7000 });
    const notices = { count: 0 };
    const environment: ShareTargetEnvironment = {
        scope: SCOPE,
        inbox,
        notifyAsync: options.notifyAsync ?? (async () => {
            notices.count++;
        }),
    };

    return { caches, inbox, environment, notices };
}

describe('isShareRequest', () => {
    it('takes a POST to the share address under the worker’s scope, whatever its query', () => {
        // Act & Assert
        expect(isShareRequest({ method: 'POST', url: SHARE_URL }, SCOPE)).toBe(true);
        expect(isShareRequest({ method: 'POST', url: `${SHARE_URL}?source=gallery` }, SCOPE)).toBe(true);
    });

    it('leaves every other request alone', () => {
        // Act & Assert
        expect(isShareRequest({ method: 'GET', url: SHARE_URL }, SCOPE)).toBe(false);
        expect(isShareRequest({ method: 'POST', url: SCOPE }, SCOPE)).toBe(false);
        expect(isShareRequest({ method: 'POST', url: 'https://ether.test/share' }, SCOPE)).toBe(false);
        expect(isShareRequest({ method: 'POST', url: `${SHARE_URL}/more` }, SCOPE)).toBe(false);
        expect(isShareRequest({ method: 'POST', url: 'https://other.test/ether-web-app/share' }, SCOPE)).toBe(false);
    });
});

describe('handleShareAsync', () => {
    it('stores the shared files, tells the open windows and redirects to the app', async () => {
        // Arrange
        const { inbox, environment, notices } = setup();
        const request = shareRequest([
            ['files', file('IMG_0001.jpg', 'first')],
            ['files', file('clip.mov', 'second!', 'video/quicktime')],
        ]);

        // Act
        const response = await handleShareAsync(request, environment);
        const stored = await inbox.listAsync();

        // Assert
        expect(response.status).toBe(303);
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=received');
        expect(stored.map(item => [item.name, item.type, item.size, item.sharedAt])).toEqual([
            ['IMG_0001.jpg', 'image/jpeg', 5, 7000],
            ['clip.mov', 'video/quicktime', 7, 7000],
        ]);
        expect(notices.count).toBe(1);
    });

    it('keeps the files where a page that opens later finds them, bytes included', async () => {
        // Arrange
        const { caches, environment } = setup();
        await handleShareAsync(shareRequest([['files', file('notes.txt', 'shared bytes', 'text/plain')]]), environment);
        const page = createShareInbox({ caches, baseUrl: SCOPE });

        // Act
        const listed = await page.listAsync();
        const read = await page.readAsync(listed[0]?.id ?? '');

        // Assert
        expect(listed.map(item => item.name)).toEqual(['notes.txt']);
        expect(await read?.text()).toBe('shared bytes');
    });

    it('leaves out the title, text and link that come along: Ether sends files only', async () => {
        // Arrange
        const { inbox, environment } = setup();
        const request = shareRequest([
            ['title', 'Holiday'],
            ['text', 'Look at this'],
            ['url', 'https://example.test/album'],
            ['files', file('IMG_0001.jpg', 'first')],
        ]);

        // Act
        await handleShareAsync(request, environment);

        // Assert
        expect((await inbox.listAsync()).map(item => item.name)).toEqual(['IMG_0001.jpg']);
    });

    it('takes a file whatever field it comes in', async () => {
        // Arrange
        const { inbox, environment } = setup();
        const request = shareRequest([
            ['text', file('shared.txt', 'a text file', 'text/plain')],
            ['media', file('a.jpg', 'a')],
        ]);

        // Act
        await handleShareAsync(request, environment);

        // Assert
        expect((await inbox.listAsync()).map(item => item.name)).toEqual(['shared.txt', 'a.jpg']);
    });

    it('says a share without files was empty, and stores nothing', async () => {
        // Arrange
        const { caches, environment, notices } = setup();
        const request = shareRequest([['title', 'A link'], ['url', 'https://example.test/']]);

        // Act
        const response = await handleShareAsync(request, environment);

        // Assert
        expect(response.status).toBe(303);
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=empty');
        expect(caches.names).toEqual([]);
        expect(notices.count).toBe(0);
    });

    it('ignores the nameless, empty part of a file input left empty, and keeps a named empty file', async () => {
        // Arrange
        const { inbox, environment } = setup();
        const request = shareRequest([
            ['files', file('', '', 'application/octet-stream')],
            ['files', file('empty.txt', '', 'text/plain')],
        ]);

        // Act
        await handleShareAsync(request, environment);

        // Assert
        expect((await inbox.listAsync()).map(item => [item.name, item.size])).toEqual([['empty.txt', 0]]);
    });

    it('says the share failed when storage is full, and leaves nothing half stored', async () => {
        // Arrange
        const { caches, inbox, environment, notices } = setup();
        caches.failPutNumber = 2;
        const request = shareRequest([['files', file('a.jpg', 'a')], ['files', file('b.jpg', 'b')]]);

        // Act
        const response = await handleShareAsync(request, environment);

        // Assert
        expect(response.status).toBe(303);
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=failed');
        expect(await inbox.listAsync()).toEqual([]);
        expect(notices.count).toBe(0);
    });

    it('says the share failed when the body can’t be read as a form', async () => {
        // Arrange
        const { caches, environment } = setup();
        const request = new Request(SHARE_URL, {
            method: 'POST',
            body: 'not a form',
            headers: { 'content-type': 'text/plain' },
        });

        // Act
        const response = await handleShareAsync(request, environment);

        // Assert
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=failed');
        expect(caches.names).toEqual([]);
    });

    it('keeps the files when the open windows can’t be told', async () => {
        // Arrange
        const { inbox, environment } = setup({ notifyAsync: async () => Promise.reject(new Error('no clients')) });

        // Act
        const response = await handleShareAsync(shareRequest([['files', file('a.jpg', 'a')]]), environment);

        // Assert
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=received');
        expect((await inbox.listAsync()).map(item => item.name)).toEqual(['a.jpg']);
    });

    it('redirects to its own scope only, with nothing of the request in the address', async () => {
        // Arrange
        const { environment } = setup();
        const request = shareRequest(
            [['url', 'https://other.test/steal'], ['files', file('secret plans.pdf', 'secret', 'application/pdf')]],
            `${SHARE_URL}?next=https://other.test/&name=secret`,
        );

        // Act
        const response = await handleShareAsync(request, environment);
        const location = new URL(response.headers.get('location') ?? '');

        // Assert
        expect(location.origin).toBe('https://ether.test');
        expect(location.href).toBe('https://ether.test/ether-web-app/?share=received');
    });

    it('stores nothing that a form on another site posts, and just opens the app', async () => {
        // Arrange
        const { caches, environment, notices } = setup();
        const request = shareRequest([['files', file('planted.exe', 'planted', 'application/octet-stream')]]);
        Object.defineProperty(request, 'referrer', { value: 'https://other.test/page.html' });

        // Act
        const response = await handleShareAsync(request, environment);

        // Assert
        expect(response.status).toBe(303);
        expect(response.headers.get('location')).toBe(SCOPE);
        expect(caches.names).toEqual([]);
        expect(notices.count).toBe(0);
    });

    it('takes a share that carries the app’s own address as its referrer', async () => {
        // Arrange
        const { caches, environment } = setup();
        const request = shareRequest([['files', file('a.jpg', 'a')]]);
        Object.defineProperty(request, 'referrer', { value: `${SCOPE}index.html` });

        // Act
        const response = await handleShareAsync(request, environment);

        // Assert
        expect(response.headers.get('location')).toBe('https://ether.test/ether-web-app/?share=received');
        expect(caches.urls(SHARE_CACHE_NAME)).toHaveLength(1);
    });
});

describe('shareLaunchUrl', () => {
    it('is the app’s address under the scope, with how the share ended', () => {
        // Act & Assert
        expect(shareLaunchUrl(SCOPE)).toBe('https://ether.test/ether-web-app/');
        expect(shareLaunchUrl(SCOPE, 'received')).toBe('https://ether.test/ether-web-app/?share=received');
        expect(shareLaunchUrl('http://127.0.0.1:5173/', 'failed')).toBe('http://127.0.0.1:5173/?share=failed');
    });
});
