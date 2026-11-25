import type { LogEntry, LogSink } from './logger.js';

// A log entry with the page load it came from.
export interface StoredLogEntry extends LogEntry {
    readonly runId: string;
}

// Where the sink keeps its entries; `src/storage` keeps them in the database's `logs` store.
export interface LogStore {
    // Adds the entries in one write.
    appendAsync(entries: readonly StoredLogEntry[]): Promise<void>;
    // Keeps only the newest `limit` entries of one run.
    trimRunAsync(runId: string, limit: number): Promise<void>;
    // Keeps only the newest run before `runId`, and returns its entries.
    readPreviousRunAsync(runId: string): Promise<LogEntry[]>;
    clearAsync(): Promise<void>;
}

export interface DatabaseSink extends LogSink {
    readonly name: 'indexeddb';
    // Writes the queue now; the sink also does it once a second.
    flushAsync(): Promise<void>;
    // DL-12: the last entries of the page load before this one.
    readPreviousRunAsync(): Promise<LogEntry[]>;
    clearAsync(): Promise<void>;
    // "Keep previous run" (16.3): entries kept per run from the next flush on.
    setLimit(limit: number): void;
}

export interface DatabaseSinkOptions {
    readonly store: LogStore;
    readonly runId: string;
    // Entries kept per run.
    readonly limit?: number;
    readonly flushIntervalMs?: number;
    readonly setInterval?: (handler: () => void, ms: number) => unknown;
    readonly clearInterval?: (handle: unknown) => void;
}

export function createDatabaseSink(options: DatabaseSinkOptions): DatabaseSink {
    const { store, runId } = options;
    let limit = options.limit ?? 1000;
    const startTimer = options.setInterval ?? ((handler, ms) => globalThis.setInterval(handler, ms));
    const stopTimer = options.clearInterval ?? (handle => globalThis.clearInterval(handle as number));
    let queue: StoredLogEntry[] = [];
    let previousRun: Promise<LogEntry[]> | undefined;
    let writing = false;

    const flushAsync = async (): Promise<void> => {
        if (writing || queue.length === 0) {
            return;
        }

        writing = true;
        const pending = queue.slice(-limit);
        queue = [];

        try {
            await store.appendAsync(pending);
            await store.trimRunAsync(runId, limit);
        } catch {
            // LG-07: a full database drops the oldest entries rather than failing the app.
            await store.trimRunAsync(runId, Math.floor(limit / 2)).catch(() => undefined);
        } finally {
            writing = false;
        }
    };

    const timer = startTimer(() => {
        void flushAsync();
    }, options.flushIntervalMs ?? 1000);

    return {
        name: 'indexeddb',
        write: entry => {
            queue.push({ ...entry, runId });
            if (queue.length > limit) {
                queue.splice(0, queue.length - limit);
            }
        },
        flushAsync,
        readPreviousRunAsync: () => {
            previousRun ??= store.readPreviousRunAsync(runId);

            return previousRun;
        },
        clearAsync: async () => {
            queue = [];
            await store.clearAsync();
        },
        setLimit: next => {
            limit = Math.max(1, Math.floor(next));
        },
        dispose: () => {
            stopTimer(timer);
            void flushAsync();
        },
    };
}
