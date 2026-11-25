import { describe, expect, it } from 'vitest';
import { createDatabaseSink } from './logDatabaseSink.js';
import type { DatabaseSinkOptions, LogStore, StoredLogEntry } from './logDatabaseSink.js';
import type { LogEntry } from './logger.js';

interface FakeLogStore extends LogStore {
    readonly entries: StoredLogEntry[];
    readonly calls: string[];
    // Makes the next appends fail, as a full device does.
    isFull: boolean;
    // Holds appends until it is called, to keep a write in flight.
    holdAppends(): () => void;
}

// The store's rules in memory: entries in order, trimmed per run, the previous run kept on read.
function createFakeLogStore(): FakeLogStore {
    let held: Promise<void> | undefined;
    const store: FakeLogStore = {
        entries: [],
        calls: [],
        isFull: false,
        holdAppends: () => {
            let release: () => void = () => undefined;
            held = new Promise(resolve => {
                release = resolve;
            });

            return release;
        },
        appendAsync: async entries => {
            store.calls.push(`append ${entries.length}`);
            await held;
            if (store.isFull) {
                throw new DOMException('Storage full', 'QuotaExceededError');
            }

            store.entries.push(...entries);
        },
        trimRunAsync: async (runId, limit) => {
            store.calls.push(`trim ${runId} to ${limit}`);
            const ofRun = store.entries.filter(entry => entry.runId === runId);
            const dropped = new Set(ofRun.slice(0, Math.max(0, ofRun.length - limit)));
            store.entries.splice(0, store.entries.length, ...store.entries.filter(entry => !dropped.has(entry)));
        },
        readPreviousRunAsync: async runId => {
            store.calls.push(`read previous of ${runId}`);
            const previousRunId = [...store.entries].reverse().find(entry => entry.runId !== runId)?.runId;

            return store.entries
                .filter(entry => entry.runId === previousRunId)
                .map(({ runId: _, ...entry }) => entry);
        },
        clearAsync: async () => {
            store.calls.push('clear');
            store.entries.length = 0;
        },
    };

    return store;
}

function entry(msg: string): LogEntry {
    return { t: 0, wall: 1, level: 'info', cat: 'app', msg };
}

// A sink whose timer never fires by itself: the tests flush.
function createSink(store: LogStore, options: Partial<DatabaseSinkOptions> = {}) {
    const timer = { stopped: false };
    const sink = createDatabaseSink({
        store,
        runId: 'run-1',
        setInterval: () => timer,
        clearInterval: () => {
            timer.stopped = true;
        },
        ...options,
    });

    return { sink, timer };
}

describe('createDatabaseSink', () => {
    it('writes the queued entries with their run in one append, then trims the run to its limit', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink } = createSink(store);
        sink.write(entry('a'));
        sink.write(entry('b'));

        // Act
        await sink.flushAsync();

        // Assert
        expect(store.calls).toEqual(['append 2', 'trim run-1 to 1000']);
        expect(store.entries).toEqual([{ ...entry('a'), runId: 'run-1' }, { ...entry('b'), runId: 'run-1' }]);
    });

    it('keeps only the newest entries within the limit while they wait', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink } = createSink(store, { limit: 2 });

        // Act
        for (const msg of ['a', 'b', 'c']) {
            sink.write(entry(msg));
        }
        await sink.flushAsync();

        // Assert
        expect(store.entries.map(stored => stored.msg)).toEqual(['b', 'c']);
    });

    it('drops the older half of the run when a write fails, and never throws (LG-07)', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink } = createSink(store, { limit: 10 });
        sink.write(entry('a'));
        store.isFull = true;

        // Act
        const flushed = sink.flushAsync();

        // Assert
        await expect(flushed).resolves.toBeUndefined();
        expect(store.calls).toEqual(['append 1', 'trim run-1 to 5']);
    });

    it('runs one write at a time', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink } = createSink(store);
        const release = store.holdAppends();
        sink.write(entry('a'));
        const first = sink.flushAsync();
        sink.write(entry('b'));

        // Act
        await sink.flushAsync();
        release();
        await first;
        await sink.flushAsync();

        // Assert
        expect(store.calls).toEqual(['append 1', 'trim run-1 to 1000', 'append 1', 'trim run-1 to 1000']);
    });

    it('reads the previous run once per page load (DL-12)', async () => {
        // Arrange
        const store = createFakeLogStore();
        store.entries.push({ ...entry('before'), runId: 'run-0' });
        const { sink } = createSink(store);

        // Act
        const first = await sink.readPreviousRunAsync();
        const second = await sink.readPreviousRunAsync();

        // Assert
        expect(first).toEqual([entry('before')]);
        expect(second).toBe(first);
        expect(store.calls).toEqual(['read previous of run-1']);
    });

    it('clears the store and what still waits', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink } = createSink(store);
        sink.write(entry('a'));

        // Act
        await sink.clearAsync();
        await sink.flushAsync();

        // Assert
        expect(store.calls).toEqual(['clear']);
    });

    it('stops its timer and writes what waits when disposed', async () => {
        // Arrange
        const store = createFakeLogStore();
        const { sink, timer } = createSink(store);
        sink.write(entry('a'));

        // Act
        sink.dispose?.();
        await new Promise(resolve => setTimeout(resolve, 0));

        // Assert
        expect(timer.stopped).toBe(true);
        expect(store.entries.map(stored => stored.msg)).toEqual(['a']);
    });
});
