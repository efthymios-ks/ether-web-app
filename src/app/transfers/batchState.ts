import { UNFINISHED_STATES } from '../../client/clientTypes.js';
import type { BatchProgress, BatchRecord, FileRecord } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import type { LiveRate } from '../format.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import { describeClientError } from './fileErrors.js';
import { isSkipped, isStoppedFile } from './fileStatus.js';
import { recordKey } from './transferTracker.js';

// BK-01: one selection is one batch. The Total progress (totalProgress.ts) follows each batch it shows through
// one of these: the batch's files as the store and the tracker give them, whether any still move or wait, whether
// it stopped, and its counts, bytes, speed and time left through totals(). Stop keeps what arrived on both devices.

export interface BatchTotals {
    readonly total: number;
    readonly done: number;
    readonly saved: number;
    readonly failed: number;
    readonly canceled: number;
    // Stopped with what arrived kept, waiting for Resume.
    readonly stopped: number;
    // Done without moving: the other device already had them.
    readonly skipped: number;
    readonly bytesDone: number;
    readonly totalBytes: number;
    // While the batch moves, from its live progress.
    readonly rate?: LiveRate;
}

export interface BatchState {
    readonly batchId: string;
    readonly batch: BatchRecord;
    // Files still to move, other than those waiting to be picked again or for Resume.
    readonly isRunning: boolean;
    // Nothing moves or waits, and some files wait for Resume.
    readonly isStopped: boolean;
    totals(): BatchTotals;
    update(batch: BatchRecord): void;
    // The batch's files from the store, the tracker's latest copy of each winning.
    setFiles(records: readonly FileRecord[]): void;
    updateProgress(progress: BatchProgress): void;
    // Files of the session that changed; the state keeps those of its batch.
    updateFiles(records: readonly FileRecord[]): void;
}

// A stopped file waits for Resume, not for its turn, so it doesn't keep its batch running.
export function isMovingOrWaiting(record: FileRecord): boolean {
    return UNFINISHED_STATES.includes(record.state) && record.state !== 'needs-file' && !isStoppedFile(record);
}

// Facts of a line joined the way the Total progress tells them: "2 of 6 done · 1 failed · 3 stopped".
export function joinParts(first: Translation, rest: readonly Translation[]): Translation {
    const [next, ...others] = rest;

    return next == null
        ? first
        : { key: 'transfers.join.parts', params: { first, second: joinParts(next, others) } };
}

// The counts that apply, after the line's first fact: "· 2 skipped · 1 failed".
export function countParts(counts: ReadonlyArray<readonly [number | undefined, TranslationKey]>): Translation[] {
    return counts
        .filter(([count]) => count != null && count > 0)
        .map(([count, key]) => ({ key, params: { count: count ?? 0 } }));
}

// Pages that arrived so far, from the records, for a batch without live progress.
function bytesOf(record: FileRecord): number {
    if (record.state === 'done') {
        return record.size;
    }

    const pagination = record.pagination;
    if (pagination == null || pagination.totalPages === 0) {
        return 0;
    }

    return Math.min(record.size, (pagination.pagesDone / pagination.totalPages) * record.size);
}

// Each batch in turn, a failure said in a toast without stopping the others.
async function forEachBatchAsync(
    context: AppContext,
    states: readonly BatchState[],
    act: (batch: BatchRecord) => Promise<unknown>,
): Promise<void> {
    for (const state of states) {
        try {
            await act(state.batch);
        } catch (error) {
            context.dialogs.toast(describeClientError(error), { tone: 'fail' });
        }
    }
}

// Stops every file of these batches that hasn't finished, here and on the other device, keeping what arrived.
export function stopBatchesAsync(context: AppContext, states: readonly BatchState[]): Promise<void> {
    return forEachBatchAsync(context, states, batch => (
        context.client.stopBatchAsync(batch.sessionId, batch.batchId, batch.direction)
    ));
}

// The stopped files of these batches continue on both devices from what arrived.
export function resumeBatchesAsync(context: AppContext, states: readonly BatchState[]): Promise<void> {
    return forEachBatchAsync(context, states, batch => (
        context.client.resumeBatchAsync(batch.sessionId, batch.batchId, batch.direction)
    ));
}

export function createBatchState(context: AppContext, initial: BatchRecord): BatchState {
    let batch = initial;
    let progress: BatchProgress | undefined = context.tracker.getBatchProgress(batch.sessionId, batch.batchId);
    // The batch's files by record key, each the latest copy seen.
    const files = new Map<string, FileRecord>();

    const isMine = (record: FileRecord): boolean => record.sessionId === batch.sessionId
        && record.direction === batch.direction
        && record.batchId === batch.batchId;

    const latest = (record: FileRecord): FileRecord => context.tracker.getRecord(record) ?? record;

    const isRunning = (): boolean => [...files.values()].some(isMovingOrWaiting);

    const stoppedCount = (): number => [...files.values()].filter(isStoppedFile).length;

    const totals = (): BatchTotals => {
        const running = isRunning();
        const all = [...files.values()];
        const totalBytes = progress?.totalBytes ?? batch.totalBytes;
        const fromFiles = all.reduce((sum, record) => sum + bytesOf(record), 0);

        return {
            total: progress?.total ?? batch.itemCount,
            done: progress?.done ?? batch.received,
            saved: progress?.saved ?? batch.saved,
            failed: progress?.failed ?? batch.failed,
            canceled: progress?.canceled ?? batch.canceled ?? 0,
            stopped: stoppedCount(),
            skipped: all.filter(isSkipped).length,
            bytesDone: progress?.bytesDone ?? (all.length === 0 && !running ? totalBytes : fromFiles),
            totalBytes,
            ...(running && progress != null ? { rate: progress } : {}),
        };
    };

    return {
        batchId: batch.batchId,
        get batch() {
            return batch;
        },
        get isRunning() {
            return isRunning();
        },
        get isStopped() {
            return !isRunning() && stoppedCount() > 0;
        },
        totals,
        update: next => {
            batch = next;
        },
        setFiles: records => {
            files.clear();
            for (const record of records.filter(isMine)) {
                files.set(recordKey(record), latest(record));
            }
        },
        updateProgress: next => {
            progress = next;
        },
        updateFiles: records => {
            for (const record of records.filter(isMine)) {
                files.set(recordKey(record), record);
            }
        },
    };
}
