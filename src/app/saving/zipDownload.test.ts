import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BatchProgress } from '../../client/clientTypes.js';
import { buttonByText, createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import { createBatchRecord, createFileRecord, createSession } from '../testing/fakeClient.js';
import { downloadZipAsync, zipFileName } from './zipDownload.js';

let harness: TestApp | undefined;
let downloads: string[] = [];

const captureDownload = (event: Event): void => {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLAnchorElement && target.hasAttribute('download')) {
        downloads.push(target.download);
        event.preventDefault();
    }
};

function received(fileId: string, batchId = 'batch-1', overrides: Parameters<typeof createFileRecord>[0] = {}) {
    return createFileRecord({ fileId, batchId, direction: 'in', state: 'done', hasData: true, name: `${fileId}.jpg`, ...overrides });
}

function finished(overrides: Partial<BatchProgress> = {}): BatchProgress {
    return {
        batchId: 'batch-1',
        sessionId: 'session-1',
        direction: 'in',
        total: 3,
        done: 2,
        saved: 0,
        failed: 1,
        canceled: 0,
        bytesDone: 6_000_000,
        totalBytes: 9_000_000,
        bytesPerSecond: 0,
        ...overrides,
    };
}

async function connectAsync(options: TestAppOptions = {}): Promise<TestApp> {
    harness = createTestApp({ ...options, client: { sessions: [createSession()], ...options.client } });
    await harness.app.startAsync();
    harness.client.connect();
    await settleAsync();

    return harness;
}

describe('ZIP download', () => {
    beforeEach(() => {
        downloads = [];
        localStorage.clear();
        document.addEventListener('click', captureDownload, true);
    });

    afterEach(() => {
        document.removeEventListener('click', captureDownload, true);
        harness?.dispose();
        harness = undefined;
    });

    it('names the ZIP ether_yyyyMMdd_HHmm.zip in local time, with no device name', () => {
        // Act
        const names = [new Date(2026, 11, 3, 7, 44), new Date(2026, 0, 2, 13, 5)].map(date => zipFileName(date));

        // Assert
        expect(names).toEqual(['ether_20261203_0744.zip', 'ether_20260102_1305.zip']);
    });

    it('downloads the files as one ZIP and marks them saved by ZIP, with no unzip steps', async () => {
        // Arrange
        const { app, client } = await connectAsync();

        // Act
        await downloadZipAsync(app.context, { fileIds: ['a', 'b'], sessionId: 'session-1' });
        await settleAsync();
        await downloadZipAsync(app.context, { fileIds: ['c'], sessionId: 'session-1' });
        await settleAsync();

        // Assert
        expect(downloads).toHaveLength(2);
        expect(downloads[0]).toMatch(/^ether_\d{8}_\d{4}\.zip$/);
        expect(client.callsTo('markSavedAsync')).toEqual([['session-1', ['a', 'b']], ['session-1', ['c']]]);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(document.body.textContent).not.toMatch(/unzip|extract|Open the ZIP/i);
    });

    it('downloads nothing when a stored copy is damaged, and says which one', async () => {
        // Arrange
        const { app, client } = await connectAsync({ client: { files: [received('a'), received('b', 'batch-1', { name: 'IMG_7.HEIC' })] } });
        client.behaviour.damaged = ['b'];

        // Act
        const isDone = await downloadZipAsync(app.context, { fileIds: ['a', 'b'], sessionId: 'session-1' });

        // Assert
        expect(isDone).toBe(false);
        expect(downloads).toEqual([]);
        expect(client.callsTo('markSavedAsync')).toEqual([]);
        expect([...document.querySelectorAll('.toast')].at(-1)?.textContent)
            .toBe('The stored copy of IMG_7.HEIC is damaged. Ask Pixel 8 · Blue Otter to send it again.');
    });
});

describe('Download ZIP from the session’s list', () => {
    beforeEach(() => {
        downloads = [];
        document.addEventListener('click', captureDownload, true);
    });

    afterEach(() => {
        document.removeEventListener('click', captureDownload, true);
        harness?.dispose();
        harness = undefined;
        localStorage.clear();
    });

    it(
        'never downloads by itself: a finished batch shows no Total and waits in the list for a tap, on every platform',
        async () => {
            for (const platform of ['desktop', 'android', 'ios'] as const) {
                // Arrange
                downloads = [];
                const { client, root } = await connectAsync({
                    platform,
                    client: {
                        files: [received('a'), received('b'), received('broken', 'batch-1', { note: 'damaged' })],
                        batches: [createBatchRecord({ itemCount: 3, received: 3, finishedAt: 1 })],
                    },
                });
                client.emit('batch-progress', finished({ total: 3, done: 3, failed: 0 }));
                client.emit('file-done', received('a'));
                await settleAsync(450);
                const downloadsBeforeTap = downloads.length;
                const isTotalShown = root.querySelector('.total-float:not([hidden])') != null;

                // Act
                const panel = root.querySelector<HTMLElement>('.files-panel') ?? root;
                buttonByText(panel, 'Select')?.click();
                buttonByText(panel, 'Select all received')?.click();
                const label = panel.querySelector('.selection-bar [data-action="download-zip"]')
                    ?.getAttribute('aria-label');
                panel.querySelector<HTMLButtonElement>('.selection-bar [data-action="download-zip"]')?.click();
                await vi.waitFor(() => expect(downloads).toHaveLength(1));

                // Assert
                expect(downloadsBeforeTap).toBe(0);
                expect(isTotalShown).toBe(false);
                expect(label).toBe('Download ZIP (2)');
                expect(root.textContent).not.toMatch(/Ready to download|unzip/i);
                expect(client.callsTo('buildZipAsync')).toEqual([['session-1', ['a', 'b']]]);
                expect(client.callsTo('markSavedAsync')).toEqual([['session-1', ['a', 'b']]]);
                harness?.dispose();
                harness = undefined;
            }
        },
    );

    it('lists a received file whose batch this device doesn’t know, ready for a ZIP', async () => {
        // Arrange
        const { client, root } = await connectAsync({ client: { files: [received('single', 'sender-batch')] } });
        const panel = root.querySelector<HTMLElement>('.files-panel') ?? root;

        // Act
        buttonByText(panel, 'Select')?.click();
        panel.querySelector<HTMLInputElement>('.file-row[data-file-id="single"] .file-check-box')?.click();
        panel.querySelector<HTMLButtonElement>('.selection-bar [data-action="download-zip"]')?.click();
        await vi.waitFor(() => expect(downloads).toHaveLength(1));

        // Assert
        expect(root.querySelector('.total-float:not([hidden])')).toBeNull();
        expect(client.callsTo('buildZipAsync')).toEqual([['session-1', ['single']]]);
    });

    it('never mentions another way to save', async () => {
        // Act
        const { root } = await connectAsync({ client: { files: [received('a')], batches: [createBatchRecord()] } });

        // Assert
        expect(root.textContent).not.toMatch(/Share|Photos…|Save to|Download all/);
        expect(buttonByText(root, 'Save…')).toBeUndefined();
    });
});
