import { afterEach, describe, expect, it } from 'vitest';
import {
    PAGE,
    PHOTO_MEDIA,
    bytesOfAsync,
    createTestDeviceAsync,
    createTestFile,
    pairAsync,
    waitForAsync,
} from './clientHarness.js';
import type { TestDevice, TestDeviceOptions } from './clientHarness.js';
import type { FileRecord } from './clientTypes.js';
import { createFakeNetworkHub } from './fakeNetwork.js';

const devices: TestDevice[] = [];

afterEach(() => {
    for (const device of devices.splice(0)) {
        device.client.dispose();
    }
});

async function receivedAsync(
    files: readonly File[],
    bobOptions: Partial<TestDeviceOptions> = {},
): Promise<{ alice: TestDevice; bob: TestDevice; done: FileRecord[] }> {
    const hub = createFakeNetworkHub();
    const alice = await createTestDeviceAsync(hub, { name: 'Alice', media: PHOTO_MEDIA });
    const bob = await createTestDeviceAsync(hub, { name: 'Bob', media: PHOTO_MEDIA, ...bobOptions });
    devices.push(alice, bob);
    await pairAsync(alice, bob);
    const done: FileRecord[] = [];
    bob.client.on('file-done', record => done.push(record));
    await alice.client.sendFilesAsync(files);
    await waitForAsync(() => done.length === files.length, 10_000, 'received');

    return { alice, bob, done };
}

async function recordAsync(device: TestDevice, fileId: string): Promise<FileRecord | undefined> {
    const sessionId = (await device.client.listSessionsAsync())[0]?.sessionId ?? '';

    return (await device.client.listFilesAsync({ sessionId, direction: 'in' })).find(record => record.fileId === fileId);
}

describe('verify before saving (getReceivedFileAsync)', () => {
    it('re-hashes the stored pages and refuses a damaged one, marking the file damaged', async () => {
        // Arrange
        const file = createTestFile('scan.pdf', 3 * PAGE, 1301, 'application/pdf');
        const { bob, done } = await receivedAsync([file]);
        const record = done[0] as FileRecord;
        const states: FileRecord[] = [];
        bob.client.on('file-state', state => states.push(state));
        const intact = await bob.client.getReceivedFileAsync(record);
        await bob.disk.changePageAsync({ ...record, pageIndex: 1 }, page => ({ ...page, data: new Blob([new Uint8Array(page.data.size)]) }));

        // Act
        const error = await bob.client.getReceivedFileAsync(record).catch((caught: unknown) => caught);

        // Assert
        expect(await bytesOfAsync(intact)).toEqual(await bytesOfAsync(file));
        expect(error).toMatchObject({ name: 'ClientError', code: 'verify-failed', fileId: record.fileId });
        expect(states.at(-1)).toMatchObject({ fileId: record.fileId, note: 'damaged' });
        expect((await recordAsync(bob, record.fileId))?.note).toBe('damaged');
    });

    it('refuses a file with a missing page', async () => {
        // Arrange
        const { bob, done } = await receivedAsync([createTestFile('video.mp4', 2 * PAGE + 1, 1302, 'video/mp4')]);
        const record = done[0] as FileRecord;
        await bob.disk.changePageAsync({ ...record, pageIndex: 0 }, () => undefined);

        // Act
        const error = await bob.client.getReceivedFileAsync(record).catch((caught: unknown) => caught);

        // Assert
        expect(error).toMatchObject({ code: 'verify-failed' });
        expect((await recordAsync(bob, record.fileId))?.note).toBe('damaged');
    });
});

describe('saving never deletes', () => {
    it('keeps a downloaded file\'s pages, also across a restart', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await createTestDeviceAsync(hub, { name: 'Alice' });
        const bob = await createTestDeviceAsync(hub, { name: 'Bob' });
        devices.push(alice, bob);
        await pairAsync(alice, bob);
        const done: FileRecord[] = [];
        bob.client.on('file-done', record => done.push(record));
        const file = createTestFile('kept.bin', PAGE + 9, 1321);
        await alice.client.sendFilesAsync([file]);
        await waitForAsync(() => done.length === 1, 5000, 'received');

        // Act
        await bob.client.markSavedAsync(done[0]?.sessionId ?? '', [done[0]?.fileId ?? '']);
        bob.client.dispose();
        const reopened = await createTestDeviceAsync(hub, { name: 'Bob', disk: bob.disk });
        devices.push(reopened);

        // Assert
        expect(await recordAsync(reopened, done[0]?.fileId ?? '')).toMatchObject({ hasData: true, state: 'done' });
        expect((await recordAsync(reopened, done[0]?.fileId ?? ''))?.savedAt).toBeTypeOf('number');
        expect(await bytesOfAsync(await reopened.client.getReceivedFileAsync(done[0] as FileRecord))).toEqual(await bytesOfAsync(file));
    });
});
