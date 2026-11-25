import { afterEach, describe, expect, it } from 'vitest';
import type { BatchIncoming, BatchProgress, FileRecord } from '../../client/clientTypes.js';
import { buttonByText, createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import { createBatchRecord, createFileRecord, createSession } from '../testing/fakeClient.js';
import { DISMISSED_BATCHES_KEY, REDRAW_INTERVAL_MS } from './transferTracker.js';

// The Total progress floating at the bottom left of the session: a ring with the percent inside, which a tap opens
// into three short lines and the buttons of the moment, Stop, Resume and Done.

let harness: TestApp | undefined;

const PEER = 'Pixel 8 · Blue Otter';

function file(fileId: string, queueIndex: number, overrides: Partial<FileRecord> = {}): FileRecord {
    return createFileRecord({
        fileId,
        name: `${fileId}.MOV`,
        size: 2_000_000,
        direction: 'out',
        state: 'queued',
        batchId: 'batch-1',
        queueIndex,
        ...overrides,
    });
}

function progress(overrides: Partial<BatchProgress> = {}): BatchProgress {
    return {
        batchId: 'batch-1',
        sessionId: 'session-1',
        direction: 'out',
        total: 2,
        done: 1,
        saved: 0,
        failed: 0,
        canceled: 0,
        bytesDone: 3_000_000,
        totalBytes: 4_000_000,
        bytesPerSecond: 1_000_000,
        secondsLeft: 1,
        ...overrides,
    };
}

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

async function sendingAsync(options: TestAppOptions = {}): Promise<TestApp> {
    return openAsync({
        ...options,
        client: {
            files: [file('a', 0, { state: 'done' }), file('b', 1, { state: 'active' })],
            batches: [createBatchRecord({ direction: 'out', itemCount: 2, received: 1, totalBytes: 4_000_000 })],
        },
    });
}

async function emitAsync(app: TestApp, records: readonly FileRecord[]): Promise<void> {
    for (const record of records) {
        app.client.emit(record.state === 'done' ? 'file-done' : 'file-state', record);
    }

    await settleAsync(REDRAW_INTERVAL_MS + 400);
}

async function stoppedAsync(): Promise<TestApp> {
    const app = await sendingAsync();
    await emitAsync(app, [file('b', 1, { state: 'active' })]);
    await emitAsync(app, [file('b', 1, { state: 'paused', pausedBy: 'stop' })]);

    return app;
}

function float(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('.session-screen > .total-float');
}

function total(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('.transfer-total');
}

function ring(root: HTMLElement): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>('.total-ring');
}

function text(root: HTMLElement, selector: string): string | null | undefined {
    return total(root)?.querySelector(selector)?.textContent;
}

function visibleActions(root: HTMLElement): string[] {
    return [...(total(root)?.querySelectorAll<HTMLButtonElement>('.total-actions button:not([hidden])') ?? [])]
        .map(button => button.textContent ?? '');
}

function lastDialog(): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1);
}

describe('Total progress', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        localStorage.clear();
        document.querySelectorAll('.dialog-layer').forEach(layer => layer.replaceChildren());
    });

    it('stays away while nothing moves, and leaves out a batch that finished before this page run', async () => {
        // Act
        const { root } = await openAsync({
            client: {
                files: [file('a', 0, { state: 'done' })],
                batches: [createBatchRecord({ direction: 'out', itemCount: 1, received: 1, finishedAt: 1 })],
            },
        });

        // Assert
        expect(float(root)?.hidden).toBe(true);
    });

    it(
        'floats a ring with the percent inside while files move, a button named with its title and percent',
        async () => {
            // Arrange
            const app = await sendingAsync();

            // Act
            app.client.emit('batch-progress', progress());
            await settleAsync(REDRAW_INTERVAL_MS + 50);

            // Assert
            expect(float(app.root)?.hidden).toBe(false);
            expect(ring(app.root)?.tagName).toBe('BUTTON');
            expect(ring(app.root)?.textContent).toBe('75%');
            expect(ring(app.root)?.getAttribute('aria-label')).toBe('Total progress, 75%');
            expect(ring(app.root)?.getAttribute('aria-expanded')).toBe('false');
            expect(ring(app.root)?.style.getPropertyValue('--ring')).toBe('75');
            expect(total(app.root)?.dataset.mode).toBe('moving');
            expect(total(app.root)?.dataset.expanded).toBe('false');
            expect(total(app.root)?.querySelector('[data-action="add-files"], [data-action="send-more"]')).toBeNull();
        },
    );

    it(
        'opens and closes with a tap anywhere on it: the title with the time, the bytes with the speed, the time left',
        async () => {
            // Arrange
            const app = await sendingAsync();
            app.client.emit('batch-progress', progress());
            await settleAsync(REDRAW_INTERVAL_MS + 50);
            const drawer = total(app.root)?.querySelector<HTMLElement>('.total-drawer');

            // Act
            ring(app.root)?.click();
            const opened = {
                expanded: ring(app.root)?.getAttribute('aria-expanded'),
                controls: ring(app.root)?.getAttribute('aria-controls') === drawer?.id,
                lines: [...(drawer?.querySelectorAll<HTMLElement>('.total-details > p') ?? [])]
                    .map(line => line.textContent),
                actions: visibleActions(app.root),
            };
            drawer?.querySelector<HTMLElement>('.total-bytes')?.click();

            // Assert
            expect(opened).toEqual({
                expanded: 'true',
                controls: true,
                lines: [
                    expect.stringMatching(/^Total progress \(\d+:\d\d\)$/),
                    '3.0 MB of 4.0 MB · 1.0 MB/s',
                    '1 s left',
                ],
                actions: ['Stop'],
            });
            expect(total(app.root)?.dataset.expanded).toBe('false');
            expect(ring(app.root)?.getAttribute('aria-expanded')).toBe('false');
        },
    );

    it('waits for the connection while the link is lost', async () => {
        // Arrange
        const app = await sendingAsync();
        app.client.emit('batch-progress', progress());
        await settleAsync(REDRAW_INTERVAL_MS + 50);

        // Act
        app.client.setState('lost');
        await settleAsync();

        // Assert
        expect(text(app.root, '.total-bytes')).toBe('3.0 MB of 4.0 MB');
        expect(text(app.root, '.total-left')).toBe('Waiting for the connection…');
    });

    it(
        'asks before Stop, which does only its own action, then stops every batch still moving, keeping what arrived',
        async () => {
            // Arrange
            const { root, client } = await sendingAsync();
            ring(root)?.click();

            // Act
            buttonByText(total(root) ?? root, 'Stop')?.click();
            await settleAsync();
            const dialog = lastDialog();
            const asked = {
                title: dialog?.querySelector('h2')?.textContent,
                message: dialog?.querySelector('.dialog-message')?.textContent,
                buttons: [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
                    .map(button => button.textContent),
                expanded: total(root)?.dataset.expanded,
            };
            buttonByText(dialog ?? document.body, 'Stop')?.click();
            await settleAsync();

            // Assert
            expect(asked).toEqual({
                title: 'Stop sending?',
                message: `Finished files stay. Files still moving stop here and on ${PEER}; `
                    + 'what arrived is kept, so you can resume them later.',
                buttons: ['Keep going', 'Stop'],
                expanded: 'true',
            });
            expect(client.callsTo('stopBatchAsync')).toEqual([['session-1', 'batch-1', 'out']]);
            expect(client.callsTo('cancelBatchAsync')).toEqual([]);
        },
    );

    it('turns orange once stopped, with Resume and Done, and Resume continues the files', async () => {
        // Arrange
        const app = await stoppedAsync();
        const stopped = {
            ring: ring(app.root)?.getAttribute('aria-label'),
            mode: total(app.root)?.dataset.mode,
            isStopped: total(app.root)?.dataset.stopped,
            title: text(app.root, '.total-title'),
            clock: text(app.root, '.total-clock'),
            left: text(app.root, '.total-left'),
            actions: visibleActions(app.root),
            status: text(app.root, '[role="status"]'),
            row: app.root.querySelector('.file-row[data-file-id="b"] .file-list-status')?.textContent,
        };

        // Act
        buttonByText(total(app.root) ?? app.root, 'Resume')?.click();
        await settleAsync();

        // Assert
        expect(stopped).toEqual({
            ring: expect.stringMatching(/^Stopped, \d+%$/),
            mode: 'stopped',
            isStopped: 'true',
            title: 'Stopped',
            clock: expect.stringMatching(/^\(\d+:\d\d\)$/),
            left: 'What arrived is kept. Resume continues from there.',
            actions: ['Resume', 'Done'],
            status: 'Stopped. 1 of 2 done · 1 stopped.',
            row: 'Stopped',
        });
        expect(app.client.callsTo('resumeBatchAsync')).toEqual([['session-1', 'batch-1', 'out']]);
    });

    it('keeps a stopped batch after a reload until Done, offering Resume only while connected', async () => {
        // Arrange
        const stoppedFiles = [file('a', 0, { state: 'done' }), file('b', 1, { state: 'paused', pausedBy: 'stop' })];
        const batches = [createBatchRecord({ direction: 'out', itemCount: 2, received: 1, totalBytes: 4_000_000 })];
        const offline = await openAsync({ client: { files: stoppedFiles, batches } }, false);
        const whileOffline = {
            isShown: float(offline.root)?.hidden === false,
            actions: visibleActions(offline.root),
            left: text(offline.root, '.total-left'),
        };
        offline.client.connect();
        await settleAsync(300);
        const whileConnected = visibleActions(offline.root);

        // Act
        buttonByText(total(offline.root) ?? offline.root, 'Done')?.click();
        offline.app.navigate({ name: 'home' });
        offline.app.navigate({ name: 'session', sessionId: 'session-1' });
        await settleAsync(300);

        // Assert
        expect(whileOffline).toEqual({
            isShown: true,
            actions: ['Done'],
            left: `What arrived is kept. Connect to ${PEER} again to resume.`,
        });
        expect(whileConnected).toEqual(['Resume', 'Done']);
        expect(float(offline.root)?.hidden).toBe(true);
    });

    it('keeps a stopped batch gone after Done, also after a reload', async () => {
        // Arrange
        const stoppedFiles = [file('a', 0, { state: 'done' }), file('b', 1, { state: 'paused', pausedBy: 'stop' })];
        const batches = [createBatchRecord({ direction: 'out', itemCount: 2, received: 1, totalBytes: 4_000_000 })];
        const first = await openAsync({ client: { files: stoppedFiles, batches } });
        buttonByText(total(first.root) ?? first.root, 'Done')?.click();
        const saved = localStorage.getItem(DISMISSED_BATCHES_KEY);
        first.dispose();

        // Act
        // A reload: a new page run with the same stored files, and what this device saved before it.
        localStorage.setItem(DISMISSED_BATCHES_KEY, saved ?? '');
        const reloaded = await openAsync({ client: { files: stoppedFiles, batches } });

        // Assert
        expect(saved).toBe(JSON.stringify(['session-1:batch-1']));
        expect(float(reloaded.root)?.hidden).toBe(true);
    });

    it('keeps a stopped batch gone after Done while the client still reports its progress', async () => {
        // Arrange
        const app = await stoppedAsync();

        // Act
        buttonByText(total(app.root) ?? app.root, 'Done')?.click();
        // A stopped batch hasn't ended, so the client goes on sampling it: done + failed + cancelled < total.
        app.client.emit('batch-progress', progress({ bytesPerSecond: 0, secondsLeft: undefined }));
        await settleAsync(REDRAW_INTERVAL_MS + 400);

        // Assert
        expect(float(app.root)?.hidden).toBe(true);
    });

    it(
        'turns green with a ✓ once finished, with Done alone, which takes it away and moves focus to the pickers',
        async () => {
            // Arrange
            const app = await sendingAsync();
            await emitAsync(app, [file('b', 1, { state: 'active' })]);
            ring(app.root)?.click();

            // Act
            await emitAsync(app, [file('b', 1, { state: 'done' })]);
            const finished = {
                ring: ring(app.root)?.getAttribute('aria-label'),
                check: ring(app.root)?.querySelector('.total-ring-value .icon') != null,
                percent: ring(app.root)?.textContent,
                mode: total(app.root)?.dataset.mode,
                isFinished: total(app.root)?.dataset.finished,
                title: text(app.root, '.total-title'),
                isLeftHidden: total(app.root)?.querySelector<HTMLElement>('.total-left')?.hidden,
                actions: visibleActions(app.root),
            };
            buttonByText(total(app.root) ?? app.root, 'Done')?.click();
            const afterDone = {
                isHidden: float(app.root)?.hidden,
                isFocused: document.activeElement?.classList.contains('picker-button'),
            };
            app.app.navigate({ name: 'home' });
            app.app.navigate({ name: 'session', sessionId: 'session-1' });
            await settleAsync(300);

            // Assert
            expect(finished).toEqual({
                ring: 'Finished',
                check: true,
                percent: '',
                mode: 'finished',
                isFinished: 'true',
                title: 'Finished',
                isLeftHidden: true,
                actions: ['Done'],
            });
            expect(afterDone).toEqual({ isHidden: true, isFocused: true });
            expect(float(app.root)?.hidden).toBe(true);
        },
    );

    it('starts the next transfer as the small ring again after Done', async () => {
        // Arrange
        const app = await sendingAsync();
        await emitAsync(app, [file('b', 1, { state: 'active' })]);
        ring(app.root)?.click();
        await emitAsync(app, [file('b', 1, { state: 'done' })]);
        buttonByText(total(app.root) ?? app.root, 'Done')?.click();

        // Act
        app.client.files = [...app.client.files, file('c', 0, { batchId: 'batch-2', state: 'active' })];
        app.client.batches = [...app.client.batches, createBatchRecord({ batchId: 'batch-2', direction: 'out' })];
        await emitAsync(app, [file('c', 0, { batchId: 'batch-2', state: 'active' })]);

        // Assert
        expect(float(app.root)?.hidden).toBe(false);
        expect(total(app.root)?.dataset.expanded).toBe('false');
    });

    it('plays the notification sound once when a transfer seen moving here finishes', async () => {
        // Arrange
        let plays = 0;
        const sound = {
            play: () => {
                plays++;
            },
            unlock: () => undefined,
            dispose: () => undefined,
        };
        const app = await sendingAsync({ app: { sound } });
        // Connecting played once already.
        const connected = plays;
        await emitAsync(app, [file('b', 1, { state: 'active' })]);
        const whileMoving = plays - connected;

        // Act
        await emitAsync(app, [file('b', 1, { state: 'done' })]);

        // Assert
        expect(whileMoving).toBe(0);
        expect(plays - connected).toBe(1);
    });

    it('plays no sound when a transfer stops', async () => {
        // Arrange
        let plays = 0;
        const sound = {
            play: () => {
                plays++;
            },
            unlock: () => undefined,
            dispose: () => undefined,
        };
        const app = await sendingAsync({ app: { sound } });
        const connected = plays;
        await emitAsync(app, [file('b', 1, { state: 'active' })]);

        // Act
        await emitAsync(app, [file('b', 1, { state: 'paused', pausedBy: 'stop' })]);

        // Assert
        expect(plays).toBe(connected);
    });

    it('tells screen readers when the transfer finishes, with its counts, not every percent', async () => {
        // Arrange
        const app = await sendingAsync();
        await emitAsync(app, [file('b', 1, { state: 'active' })]);
        const whileMoving = text(app.root, '[role="status"]');

        // Act
        await emitAsync(app, [file('b', 1, { state: 'done' })]);

        // Assert
        expect(whileMoving).toBe('');
        expect(text(app.root, '[role="status"]')).toMatch(/^Finished\. \d of 2 done\.$/);
    });

    it('keeps a batch that ran during this page run until Done, also after leaving the session', async () => {
        // Arrange
        const app = await sendingAsync();
        await emitAsync(app, [file('b', 1, { state: 'active' })]);
        await emitAsync(app, [file('b', 1, { state: 'done' })]);

        // Act
        app.app.navigate({ name: 'home' });
        app.app.navigate({ name: 'session', sessionId: 'session-1' });
        await settleAsync(300);

        // Assert
        expect(float(app.root)?.hidden).toBe(false);
        expect(text(app.root, '.total-title')).toBe('Finished');
    });

    it('sums the batches still moving, sent and received: one ring for both', async () => {
        // Arrange
        const app = await openAsync({
            client: {
                files: [
                    file('a', 0, { state: 'active' }),
                    file('b', 0, { batchId: 'batch-2', direction: 'in', state: 'active' }),
                ],
                batches: [
                    createBatchRecord({ direction: 'out', itemCount: 1, received: 0, createdAt: 1 }),
                    createBatchRecord({
                        batchId: 'batch-2',
                        direction: 'in',
                        itemCount: 3,
                        received: 1,
                        saved: 1,
                        createdAt: 2,
                    }),
                ],
            },
        });

        // Act
        app.client.emit('batch-progress', progress({ total: 1, done: 0 }));
        app.client.emit('batch-progress', progress({
            batchId: 'batch-2',
            direction: 'in',
            total: 3,
            done: 1,
            bytesDone: 1_000_000,
            totalBytes: 4_000_000,
        }));
        await settleAsync(REDRAW_INTERVAL_MS + 50);

        // Assert
        expect(app.root.querySelectorAll('.transfer-total')).toHaveLength(1);
        expect(ring(app.root)?.textContent).toBe('50%');
        expect(text(app.root, '.total-bytes')).toBe('4.0 MB of 8.0 MB · 2.0 MB/s');
    });

    it('shows within about a second while a batch’s events keep coming faster than the redraw delay', async () => {
        // Arrange
        const app = await openAsync();
        app.client.files = [file('big', 0, { state: 'active', size: 2_600_000_000 })];
        app.client.batches = [
            createBatchRecord({ direction: 'out', itemCount: 1, received: 0, totalBytes: 2_600_000_000 }),
        ];
        const shownAfter: number[] = [];
        const started = Date.now();

        // Act
        for (let tick = 0; tick < 20; tick++) {
            const bytesDone = tick * 50_000_000;
            app.client.emit('batch-progress', progress({ total: 1, done: 0, bytesDone, totalBytes: 2_600_000_000 }));
            await settleAsync(100);
            if (shownAfter.length === 0 && float(app.root)?.hidden === false) {
                shownAfter.push(Date.now() - started);
            }
        }

        // Assert
        expect(shownAfter).toHaveLength(1);
        expect(shownAfter[0]).toBeLessThan(1600);
    });

    it('waits for the answer before showing a batch the receive dialog asks about', async () => {
        // Arrange
        const app = await openAsync({
            client: { batches: [createBatchRecord({ batchId: 'asked', direction: 'in', received: 0 })] },
        });
        const asked: BatchIncoming = {
            batchId: 'asked',
            peerName: PEER,
            itemCount: 3,
            totalBytes: 9_000_000,
            fitsCount: 3,
            fitsBytes: 9_000_000,
            spaceIsShort: false,
        };

        // Act
        app.client.emit('batch-incoming', asked);
        await settleAsync(400);

        // Assert
        expect(float(app.root)?.hidden).toBe(true);
        expect(document.querySelector('[data-prompt="receive"]')).not.toBeNull();
    });

    it('steps aside while files are being selected, and comes back after', async () => {
        // Arrange
        const app = await sendingAsync();
        const selectButton = app.root.querySelector<HTMLButtonElement>('.files-panel [data-action="select"]');

        // Act
        selectButton?.click();
        const whileSelecting = float(app.root)?.hidden;
        selectButton?.click();

        // Assert
        expect(whileSelecting).toBe(true);
        expect(float(app.root)?.hidden).toBe(false);
    });
});
