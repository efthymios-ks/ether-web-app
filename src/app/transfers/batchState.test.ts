import { afterEach, describe, expect, it } from 'vitest';
import type { BatchProgress, FileRecord } from '../../client/clientTypes.js';
import { t } from '../localization/translations.js';
import { createTestApp } from '../testing/appHarness.js';
import type { TestApp } from '../testing/appHarness.js';
import { createBatchRecord, createFileRecord, createSession } from '../testing/fakeClient.js';
import { countParts, createBatchState, isMovingOrWaiting, joinParts } from './batchState.js';
import type { BatchState } from './batchState.js';

// BK-01: what the Total progress knows of one batch: its files, whether it runs or stopped, and its totals.

let harness: TestApp | undefined;

function file(fileId: string, overrides: Partial<FileRecord> = {}): FileRecord {
    return createFileRecord({
        fileId,
        name: `${fileId}.MOV`,
        size: 2_000_000,
        direction: 'out',
        state: 'queued',
        batchId: 'batch-1',
        ...overrides,
    });
}

function progress(overrides: Partial<BatchProgress> = {}): BatchProgress {
    return {
        batchId: 'batch-1',
        sessionId: 'session-1',
        direction: 'out',
        total: 3,
        done: 1,
        saved: 0,
        failed: 0,
        canceled: 0,
        bytesDone: 2_500_000,
        totalBytes: 6_000_000,
        bytesPerSecond: 1_000_000,
        secondsLeft: 3,
        ...overrides,
    };
}

function stateOf(records: readonly FileRecord[]): BatchState {
    harness = createTestApp({ client: { sessions: [createSession()] } });
    const batch = createBatchRecord({ direction: 'out', itemCount: 3, received: 1, totalBytes: 6_000_000 });
    const state = createBatchState(harness.app.context, batch);
    state.setFiles(records);

    return state;
}

describe('a batch’s state', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
    });

    it('runs while a file moves or waits its turn, and not for one stopped or waiting to be picked again', () => {
        // Act
        const waiting = [
            file('queued'),
            file('active', { state: 'active' }),
            file('stopped', { state: 'paused', pausedBy: 'stop' }),
            file('needs', { state: 'needs-file' }),
            file('done', { state: 'done' }),
        ].map(isMovingOrWaiting);

        // Assert
        expect(waiting).toEqual([true, true, false, false, false]);
    });

    it('reads as stopped once nothing runs and some files wait for Resume', () => {
        // Arrange
        const state = stateOf([file('a', { state: 'done' }), file('b', { state: 'active' })]);
        const whileRunning = { isRunning: state.isRunning, isStopped: state.isStopped };

        // Act
        state.updateFiles([file('b', { state: 'paused', pausedBy: 'stop' })]);

        // Assert
        expect(whileRunning).toEqual({ isRunning: true, isStopped: false });
        expect({ isRunning: state.isRunning, isStopped: state.isStopped })
            .toEqual({ isRunning: false, isStopped: true });
        expect(state.totals().stopped).toBe(1);
    });

    it('counts bytes from its files’ pages until live progress arrives, and the rate only while it runs', () => {
        // Arrange
        const pages = { pageSize: 1_048_576, totalPages: 4, currentPage: 1, pagesDone: 1, slot: null };
        const state = stateOf([
            file('a', { state: 'done' }),
            file('b', { state: 'active', pagination: pages }),
            file('c', { state: 'done', note: 'already-on-peer' }),
        ]);
        const fromFiles = state.totals();

        // Act
        state.updateProgress(progress());
        const live = state.totals();
        state.updateFiles([file('b', { state: 'done' })]);

        // Assert
        expect(fromFiles).toMatchObject({ total: 3, done: 1, skipped: 1, bytesDone: 4_500_000, totalBytes: 6_000_000 });
        expect(fromFiles.rate).toBeUndefined();
        expect(live).toMatchObject({ bytesDone: 2_500_000, rate: { bytesPerSecond: 1_000_000 } });
        expect(state.totals().rate).toBeUndefined();
    });

    it('keeps only its own files: another session’s or the other direction’s with the same batch ID stay out', () => {
        // Arrange
        const state = stateOf([file('mine', { state: 'done' })]);

        // Act
        state.updateFiles([
            file('theirs', { sessionId: 'session-2', state: 'active' }),
            file('received', { direction: 'in', state: 'active' }),
        ]);

        // Assert
        expect(state.isRunning).toBe(false);
    });
});

describe('joinParts and countParts', () => {
    it('join the counts that apply after the first fact, with " · "', () => {
        // Arrange
        const first = { key: 'transfers.total.done', params: { count: 2, total: 6 } } as const;

        // Act
        const joined = joinParts(first, countParts([
            [0, 'transfers.counts.skipped'],
            [1, 'transfers.counts.failed'],
            [undefined, 'transfers.counts.downloaded'],
            [3, 'transfers.counts.stopped'],
        ]));

        // Assert
        expect(t(joined)).toBe('2 of 6 done · 1 failed · 3 stopped');
    });
});
