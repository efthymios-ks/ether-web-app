import { afterEach, describe, expect, it } from 'vitest';
import type { FileRecord } from '../../client/clientTypes.js';
import { createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import {
    createBatchRecord,
    createFileRecord,
    createSession,
    createUnfinishedElsewhere,
} from '../testing/fakeClient.js';

// The picker buttons above the session's list: thin, icon and label on one line, always there.

let harness: TestApp | undefined;

const PEER = 'Pixel 8 · Blue Otter';

async function openAsync(options: TestAppOptions = {}, isConnected = true): Promise<TestApp> {
    harness = createTestApp({ ...options, client: { sessions: [createSession()], ...options.client } });
    await harness.app.startAsync();
    if (isConnected) {
        harness.client.connect();
    }

    harness.app.navigate({ name: 'session', sessionId: 'session-1' });
    await settleAsync(300);

    return harness;
}

function bar(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('.session-screen > .picker-buttons');
}

function buttons(root: HTMLElement): HTMLButtonElement[] {
    return [...(bar(root)?.querySelectorAll<HTMLButtonElement>('.picker-button') ?? [])];
}

function labels(root: HTMLElement): string[] {
    return buttons(root).map(button => button.textContent ?? '');
}

describe('picker buttons', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
    });

    it(
        'offer the platform’s pickers, each an icon and its label: Photos & videos and Files on a phone (§5)',
        async () => {
            // Arrange
            const { root } = await openAsync({ platform: 'ios' });
            const phone = labels(root);
            harness?.dispose();

            // Act
            const desktop = await openAsync({ platform: 'desktop' });

            // Assert
            expect(phone).toEqual(['Photos & videos', 'Files']);
            expect(labels(desktop.root)).toEqual(['Files', 'Folder']);
            expect(bar(desktop.root)?.getAttribute('role')).toBe('group');
            expect(bar(desktop.root)?.getAttribute('aria-label')).toBe('Pick files to send');
            expect(buttons(desktop.root).every(button => button.querySelector('.picker-button-icon .icon') != null))
                .toBe(true);
            expect(desktop.root.querySelector('.send-hint')).toBeNull();
        },
    );

    it('sit between the peer bar and the list, under the unfinished files of other devices', async () => {
        // Act
        const { root } = await openAsync({ client: { unfinishedElsewhere: [createUnfinishedElsewhere()] } });

        // Assert
        expect([...(root.querySelector('.session-screen')?.children ?? [])].map(child => child.classList[0])).toEqual([
            'session-status',
            'unfinished-elsewhere',
            'picker-buttons',
            'files-panel',
            'total-float',
        ]);
        expect(root.querySelector('.unfinished-elsewhere .prompt-text')?.textContent).toContain('3 unfinished files');
    });

    it('open the picker behind a button', async () => {
        // Arrange
        const { root } = await openAsync();
        let opened = 0;
        root.querySelector('[data-picker="files"]')?.addEventListener('click', () => opened++);

        // Act
        bar(root)?.querySelector<HTMLButtonElement>('[data-action="pick-files"]')?.click();

        // Assert
        expect(opened).toBe(1);
    });

    it('stay while files move, so more can be sent at any time', async () => {
        // Arrange
        const moving: FileRecord = createFileRecord({ batchId: 'batch-1', state: 'active' });
        const { root } = await openAsync({
            client: { files: [moving], batches: [createBatchRecord({ direction: 'out', itemCount: 1, received: 0 })] },
        });
        let opened = 0;
        root.querySelector('[data-picker="folder"]')?.addEventListener('click', () => opened++);

        // Act
        bar(root)?.querySelector<HTMLButtonElement>('[data-action="pick-folder"]')?.click();

        // Assert
        expect(root.querySelector<HTMLElement>('.total-float')?.hidden).toBe(false);
        expect(buttons(root).map(button => button.getAttribute('aria-disabled'))).toEqual(['false', 'false']);
        expect(opened).toBe(1);
    });

    it('grey out while not connected and say why on a tap, then wake up once connected', async () => {
        // Arrange
        const { root, client } = await openAsync({}, false);
        let opened = 0;
        root.querySelector('[data-picker="files"]')?.addEventListener('click', () => opened++);

        // Act
        bar(root)?.querySelector<HTMLButtonElement>('[data-action="pick-files"]')?.click();
        const whileOffline = buttons(root).map(button => button.getAttribute('aria-disabled'));
        client.connect();
        await settleAsync();

        // Assert
        expect(whileOffline).toEqual(['true', 'true']);
        expect(opened).toBe(0);
        expect([...document.querySelectorAll('.toast')].at(-1)?.textContent)
            .toBe(`Connect to ${PEER} first, then pick the files.`);
        expect(buttons(root).map(button => button.getAttribute('aria-disabled'))).toEqual(['false', 'false']);
    });
});
