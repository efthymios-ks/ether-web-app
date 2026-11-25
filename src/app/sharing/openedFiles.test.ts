import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeShareInbox, createSharedTestFile } from '../testing/fakeShareInbox.js';
import { storeOpenedFilesAsync } from './openedFiles.js';
import type { LaunchedHandle, LaunchParams, LaunchQueue } from './openedFiles.js';

function fileHandle(file: File): LaunchedHandle {
    return { kind: 'file', getFile: async () => file };
}

// A launch queue that hands the page `params` as soon as it sets its consumer, as the browser does with a launch
// it queued before the page asked; none when `params` is undefined.
function launchQueueWith(params: LaunchParams | undefined): LaunchQueue & { readonly consumers: number } {
    let consumers = 0;

    return {
        get consumers() {
            return consumers;
        },
        setConsumer: consumer => {
            consumers++;
            if (params != null) {
                consumer(params);
            }
        },
    };
}

function setup(params: LaunchParams | undefined) {
    const inbox = createFakeShareInbox();
    const notifyAsync = vi.fn(async () => undefined);
    const launchQueue = launchQueueWith(params);

    return { inbox, notifyAsync, launchQueue };
}

describe('storeOpenedFilesAsync', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('stores the opened files in the share inbox, in order, and tells the windows (PK-10)', async () => {
        // Arrange
        const photo = createSharedTestFile('IMG_2231.jpg');
        const tickets = createSharedTestFile('Tickets.pdf', 2000, 'application/pdf');
        const { inbox, notifyAsync, launchQueue } = setup({ files: [fileHandle(photo), fileHandle(tickets)] });

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBe('received');
        expect((await inbox.listAsync()).map(file => file.name)).toEqual(['IMG_2231.jpg', 'Tickets.pdf']);
        expect(notifyAsync).toHaveBeenCalledOnce();
        expect(launchQueue.consumers).toBe(1);
    });

    it('takes a launch that comes after the page asked', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        const photo = createSharedTestFile('IMG_2231.jpg');
        let consumer: ((params: LaunchParams) => void) | undefined;
        const launchQueue: LaunchQueue = {
            setConsumer: handler => {
                consumer = handler;
            },
        };

        // Act
        const storing = storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync: async () => undefined });
        consumer?.({ files: [fileHandle(photo)] });
        const outcome = await storing;

        // Assert
        expect(outcome).toBe('received');
        expect(inbox.ids).toHaveLength(1);
    });

    it('leaves out a folder among the opened items', async () => {
        // Arrange
        const photo = createSharedTestFile('IMG_2231.jpg');
        const { inbox, notifyAsync, launchQueue } = setup({ files: [{ kind: 'directory' }, fileHandle(photo)] });

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBe('received');
        expect((await inbox.listAsync()).map(file => file.name)).toEqual(['IMG_2231.jpg']);
    });

    it.each<[string, LaunchParams]>([
        ['a launch with no files', { files: [] }],
        ['a launch with the address only', {}],
        ['a launch with folders only', { files: [{ kind: 'directory' }] }],
    ])('says nothing and stores nothing for %s', async (_, params) => {
        // Arrange
        const { inbox, notifyAsync, launchQueue } = setup(params);

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBeUndefined();
        expect(inbox.ids).toEqual([]);
        expect(notifyAsync).not.toHaveBeenCalled();
    });

    it('starts without files when the browser hands none in time', async () => {
        // Arrange
        vi.useFakeTimers();
        const { inbox, notifyAsync, launchQueue } = setup(undefined);

        // Act
        const storing = storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync, timeoutMs: 3000 });
        await vi.advanceTimersByTimeAsync(3000);
        const outcome = await storing;

        // Assert
        expect(outcome).toBeUndefined();
        expect(inbox.ids).toEqual([]);
        expect(notifyAsync).not.toHaveBeenCalled();
    });

    it('stores none of the files when one can’t be read, and says the files didn’t arrive', async () => {
        // Arrange
        const photo = createSharedTestFile('IMG_2231.jpg');
        const moved: LaunchedHandle = {
            kind: 'file',
            getFile: async () => {
                throw new DOMException('The file was moved', 'NotFoundError');
            },
        };
        const { inbox, notifyAsync, launchQueue } = setup({ files: [fileHandle(photo), moved] });

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBe('failed');
        expect(inbox.ids).toEqual([]);
        expect(notifyAsync).not.toHaveBeenCalled();
    });

    it('says the files didn’t arrive when the inbox can’t store them', async () => {
        // Arrange
        const photo = createSharedTestFile('IMG_2231.jpg');
        const { inbox, notifyAsync, launchQueue } = setup({ files: [fileHandle(photo)] });
        inbox.addAsync = async () => {
            throw new DOMException('The quota has been exceeded', 'QuotaExceededError');
        };

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBe('failed');
        expect(notifyAsync).not.toHaveBeenCalled();
    });

    it('keeps the stored files when the windows can’t be told, since they look again later', async () => {
        // Arrange
        const photo = createSharedTestFile('IMG_2231.jpg');
        const { inbox, launchQueue } = setup({ files: [fileHandle(photo)] });
        const notifyAsync = vi.fn(async () => {
            throw new Error('No service worker');
        });

        // Act
        const outcome = await storeOpenedFilesAsync({ launchQueue, inbox, notifyAsync });

        // Assert
        expect(outcome).toBe('received');
        expect(inbox.ids).toHaveLength(1);
    });
});
