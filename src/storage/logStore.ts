import type { LogStore, StoredLogEntry } from '../core/logDatabaseSink.js';
import type { LogEntry } from '../core/logger.js';
import { INDEX, STORE, requestAsync, transactionDoneAsync } from './database.js';

// `LogStore` on IndexedDB: the database log sink's entries in the `logs` store, each with its run (DL-12).

export function createLogStore(database: IDBDatabase): LogStore {
    return {
        appendAsync: async entries => {
            const transaction = database.transaction(STORE.logs, 'readwrite');
            const store = transaction.objectStore(STORE.logs);
            for (const entry of entries) {
                store.add(entry);
            }

            await transactionDoneAsync(transaction);
        },
        trimRunAsync: (runId, limit) => trimRunAsync(database, runId, limit),
        readPreviousRunAsync: runId => readAndPruneAsync(database, runId),
        clearAsync: async () => {
            const transaction = database.transaction(STORE.logs, 'readwrite');
            transaction.objectStore(STORE.logs).clear();
            await transactionDoneAsync(transaction);
        },
    };
}

// Keeps only the newest run before this one, and returns its entries.
async function readAndPruneAsync(database: IDBDatabase, runId: string): Promise<LogEntry[]> {
    const transaction = database.transaction(STORE.logs, 'readwrite');
    const store = transaction.objectStore(STORE.logs);
    const all = (await requestAsync(store.getAll())) as StoredLogEntry[];
    const keys = await requestAsync(store.getAllKeys());
    const previousRunId = [...all].reverse().find(entry => entry.runId !== runId)?.runId;

    all.forEach((entry, index) => {
        const key = keys[index];
        if (key != null && entry.runId !== runId && entry.runId !== previousRunId) {
            store.delete(key);
        }
    });

    await transactionDoneAsync(transaction);

    return all
        .filter(entry => entry.runId === previousRunId)
        .map(({ runId: _, ...entry }) => entry);
}

async function trimRunAsync(database: IDBDatabase, runId: string, limit: number): Promise<void> {
    const transaction = database.transaction(STORE.logs, 'readwrite');
    const index = transaction.objectStore(STORE.logs).index(INDEX.logsByRun);
    const keys = await requestAsync(index.getAllKeys(IDBKeyRange.only(runId)));
    const excess = keys.length - limit;
    const store = transaction.objectStore(STORE.logs);

    for (const key of keys.slice(0, Math.max(0, excess))) {
        store.delete(key);
    }

    await transactionDoneAsync(transaction);
}
