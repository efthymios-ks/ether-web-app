import { UNFINISHED_STATES } from '../client/clientTypes.js';
import type { FileState } from '../client/clientTypes.js';
import type {
    CleanupOptions,
    CleanupResult,
    ClientStorage,
    StoredBatch,
    StoredFile,
    StoredPage,
} from '../client/storage.js';
import { INDEX, STORE, requestAsync, transactionDoneAsync } from './database.js';
import type { StoreName } from './database.js';

// `ClientStorage` on IndexedDB: every read and write of the client (CL-04), following the §7.2 write rules.

const DEVICE_KEY = 'device';
const SETTINGS_KEY = 'settings';
const DAY_MS = 24 * 60 * 60 * 1000;
const FINISHED_STATES: readonly FileState[] = Object.freeze(['done', 'failed', 'canceled']);
const BUSY_STATES: readonly FileState[] = Object.freeze(['offered', 'active', 'verifying']);

function sessionRange(sessionId: string): IDBKeyRange {
    return IDBKeyRange.bound([sessionId], [sessionId, []]);
}

function pageRangeKey(sessionId: string, fileId: string, fromPage: number): IDBKeyRange {
    return IDBKeyRange.bound([sessionId, fileId, fromPage], [sessionId, fileId, Infinity]);
}

export function createClientStorage(database: IDBDatabase): ClientStorage {
    const readAsync = async <T>(store: StoreName, read: (objectStore: IDBObjectStore) => IDBRequest): Promise<T> => {
        const transaction = database.transaction(store, 'readonly');

        return (await requestAsync(read(transaction.objectStore(store)))) as T;
    };

    const writeAsync = async (
        stores: StoreName | StoreName[],
        write: (transaction: IDBTransaction) => void,
    ): Promise<void> => {
        const transaction = database.transaction(stores, 'readwrite');
        write(transaction);
        await transactionDoneAsync(transaction);
    };

    const listFilesInStatesAsync = async (sessionId: string, states: readonly FileState[]): Promise<StoredFile[]> => {
        const transaction = database.transaction(STORE.files, 'readonly');
        const index = transaction.objectStore(STORE.files).index(INDEX.filesBySessionState);
        const lists = await Promise.all(states.map(state => requestAsync(index.getAll([sessionId, state]))));

        return (lists.flat() as StoredFile[]).sort((first, second) => first.queueIndex - second.queueIndex);
    };

    // Each record is read again in the deleting transaction; one that changed since the listing, or holds data, stays.
    const trimHistoryAsync = async (files: readonly StoredFile[]): Promise<number> => {
        if (files.length === 0) {
            return 0;
        }

        let trimmed = 0;
        await writeAsync([STORE.files, STORE.thumbs], transaction => {
            const store = transaction.objectStore(STORE.files);
            for (const file of files) {
                const request = store.get([file.sessionId, file.fileId, file.direction]);
                request.onsuccess = () => {
                    const current = request.result as StoredFile | undefined;
                    if (current == null || current.hasData || current.pagination != null
                        || current.updatedAt !== file.updatedAt) {
                        return;
                    }

                    store.delete([file.sessionId, file.fileId, file.direction]);
                    transaction.objectStore(STORE.thumbs).delete([file.sessionId, file.fileId]);
                    trimmed += 1;
                };
            }
        });

        return trimmed;
    };

    const cleanupSessionAsync = async (sessionId: string, options: CleanupOptions): Promise<CleanupResult> => {
        const files = await storage.listFilesAsync(sessionId);
        const partialCutoff = options.now - options.keepPartialDays * DAY_MS;
        const expired = files.filter(file => (
            file.direction === 'in'
            && file.pagination != null
            && file.pagination.pagesDone > 0
            && !BUSY_STATES.includes(file.state)
            && file.updatedAt < partialCutoff
        ));

        // Each expiry is checked again on the stored record: a file resumed since the listing keeps its pages.
        let expiredPartials = 0;
        for (const file of expired) {
            const patched = await storage.patchFileAsync(file.sessionId, file.fileId, file.direction, current => {
                if (current.pagination == null || BUSY_STATES.includes(current.state)
                    || current.updatedAt >= partialCutoff) {
                    return undefined;
                }

                const { pagination: _, ...rest } = current;

                return { ...rest, state: 'canceled', note: 'partial-expired', hasData: false, updatedAt: options.now };
            }, { deletePages: true });
            expiredPartials += patched ? 1 : 0;
        }

        // History never removes a file whose data is still in the app; only Delete and Clear do that.
        const historyCutoff = options.now - options.keepHistoryDays * DAY_MS;
        const finished = files
            .filter(file => FINISHED_STATES.includes(file.state) && file.pagination == null && !file.hasData)
            .sort((first, second) => (second.completedAt ?? second.updatedAt) - (first.completedAt ?? first.updatedAt));
        const trimmed = finished.filter((file, index) => (
            (file.completedAt ?? file.updatedAt) < historyCutoff || index >= options.keepHistoryPerSession
        ));
        const trimmedHistory = await trimHistoryAsync(trimmed);

        return { expiredPartials, trimmedHistory };
    };

    const storage: ClientStorage = {
        readDeviceIdAsync: () => readAsync<string | undefined>(STORE.settings, store => store.get(DEVICE_KEY)),
        writeDeviceIdAsync: deviceId => writeAsync(STORE.settings, transaction => {
            transaction.objectStore(STORE.settings).put(deviceId, DEVICE_KEY);
        }),
        readSettingsAsync: () => readAsync<unknown>(STORE.settings, store => store.get(SETTINGS_KEY)),
        writeSettingsAsync: settings => writeAsync(STORE.settings, transaction => {
            transaction.objectStore(STORE.settings).put(settings, SETTINGS_KEY);
        }),

        getSessionAsync: sessionId => readAsync(STORE.sessions, store => store.get(sessionId)),
        putSessionAsync: session => writeAsync(STORE.sessions, transaction => {
            transaction.objectStore(STORE.sessions).put(session);
        }),
        listSessionsAsync: () => readAsync(STORE.sessions, store => store.getAll()),

        getFileAsync: (sessionId, fileId, direction) =>
            readAsync(STORE.files, store => store.get([sessionId, fileId, direction])),
        putFileAsync: file => writeAsync(STORE.files, transaction => {
            transaction.objectStore(STORE.files).put(file);
        }),
        deleteFileAsync: (sessionId, fileId, direction) => writeAsync([STORE.files, STORE.pages], transaction => {
            transaction.objectStore(STORE.files).delete([sessionId, fileId, direction]);
            if (direction === 'in') {
                transaction.objectStore(STORE.pages).delete(pageRangeKey(sessionId, fileId, 0));
            }
        }),
        listFilesAsync: async sessionId => {
            const files = await readAsync<StoredFile[]>(
                STORE.files,
                store => store.index(INDEX.filesBySession).getAll(sessionId),
            );

            return files.sort((first, second) => first.queueIndex - second.queueIndex);
        },
        listFilesInStatesAsync,
        findFilesByFileIdAsync: fileId =>
            readAsync(STORE.files, store => store.index(INDEX.filesByFileId).getAll(fileId)),
        countUnfinishedAsync: async sessionId => {
            const transaction = database.transaction(STORE.files, 'readonly');
            const index = transaction.objectStore(STORE.files).index(INDEX.filesBySessionState);
            const counts = await Promise.all(
                UNFINISHED_STATES.map(state => requestAsync(index.count([sessionId, state]))),
            );

            return counts.reduce((sum, count) => sum + count, 0);
        },

        writePageAsync: (page, file) => writeAsync([STORE.pages, STORE.files], transaction => {
            transaction.objectStore(STORE.pages).put(page);
            transaction.objectStore(STORE.files).put(file);
        }),
        readPagesAsync: async (sessionId, fileId) => {
            const pages = await readAsync<StoredPage[]>(
                STORE.pages,
                store => store.getAll(pageRangeKey(sessionId, fileId, 0)),
            );

            return pages.sort((first, second) => first.pageIndex - second.pageIndex);
        },
        patchFileAsync: async (sessionId, fileId, direction, patch, patchOptions = {}) => {
            const transaction = database.transaction([STORE.files, STORE.pages], 'readwrite');
            const files = transaction.objectStore(STORE.files);
            const request = files.get([sessionId, fileId, direction]);
            let written: StoredFile | undefined;
            request.onsuccess = () => {
                const current = request.result as StoredFile | undefined;
                const next = current ? patch(current) : undefined;
                if (!next) {
                    return;
                }

                files.put(next);
                written = next;
                if (patchOptions.deletePages) {
                    transaction.objectStore(STORE.pages).delete(pageRangeKey(sessionId, fileId, 0));
                }
            };
            await transactionDoneAsync(transaction);

            return written;
        },
        putFileDeletingPagesAsync: (file, fromPage = 0) => writeAsync([STORE.files, STORE.pages], transaction => {
            transaction.objectStore(STORE.files).put(file);
            transaction.objectStore(STORE.pages).delete(pageRangeKey(file.sessionId, file.fileId, fromPage));
        }),
        movePartialAsync: async (from, to) => {
            const transaction = database.transaction([STORE.files, STORE.pages], 'readwrite');
            const pages = transaction.objectStore(STORE.pages);
            const files = transaction.objectStore(STORE.files);
            const request = pages.getAll(pageRangeKey(from.sessionId, from.fileId, 0));
            request.onsuccess = () => {
                for (const page of request.result as StoredPage[]) {
                    pages.put({ ...page, sessionId: to.sessionId } satisfies StoredPage);
                }

                pages.delete(pageRangeKey(from.sessionId, from.fileId, 0));
                files.delete([from.sessionId, from.fileId, from.direction]);
                files.put(to);
            };
            await transactionDoneAsync(transaction);
        },

        getBatchAsync: (sessionId, batchId) => readAsync(STORE.batches, store => store.get([sessionId, batchId])),
        putBatchAsync: batch => writeAsync(STORE.batches, transaction => {
            transaction.objectStore(STORE.batches).put(batch);
        }),
        listBatchesAsync: async sessionId => {
            const batches = await readAsync<StoredBatch[]>(
                STORE.batches,
                store => store.index(INDEX.batchesBySession).getAll(sessionId),
            );

            return batches.sort((first, second) => second.createdAt - first.createdAt);
        },

        getThumbAsync: (sessionId, fileId) => readAsync(STORE.thumbs, store => store.get([sessionId, fileId])),
        deleteThumbAsync: (sessionId, fileId) => writeAsync(STORE.thumbs, transaction => {
            transaction.objectStore(STORE.thumbs).delete([sessionId, fileId]);
        }),
        putThumbAsync: thumb => writeAsync(STORE.thumbs, transaction => {
            transaction.objectStore(STORE.thumbs).put(thumb);
        }),

        cleanupAsync: async options => {
            const sessions = await storage.listSessionsAsync();
            let expiredPartials = 0;
            let trimmedHistory = 0;
            for (const session of sessions) {
                const result = await cleanupSessionAsync(session.sessionId, options);
                expiredPartials += result.expiredPartials;
                trimmedHistory += result.trimmedHistory;
            }

            return { expiredPartials, trimmedHistory };
        },
        removeSessionFilesAsync: (sessionId, removal) => writeAsync(
            [STORE.files, STORE.pages, STORE.thumbs, STORE.batches],
            transaction => {
                for (const file of removal.files) {
                    transaction.objectStore(STORE.files).delete([sessionId, file.fileId, file.direction]);
                    if (file.direction === 'in') {
                        transaction.objectStore(STORE.pages).delete(pageRangeKey(sessionId, file.fileId, 0));
                    }
                }

                for (const fileId of removal.thumbFileIds) {
                    transaction.objectStore(STORE.thumbs).delete([sessionId, fileId]);
                }

                for (const batchId of removal.batchIds) {
                    transaction.objectStore(STORE.batches).delete([sessionId, batchId]);
                }
            },
        ),
        clearSessionAsync: sessionId => writeAsync(
            [STORE.sessions, STORE.files, STORE.pages, STORE.batches, STORE.thumbs],
            transaction => {
                transaction.objectStore(STORE.sessions).delete(sessionId);
                transaction.objectStore(STORE.files).delete(sessionRange(sessionId));
                transaction.objectStore(STORE.pages).delete(sessionRange(sessionId));
                transaction.objectStore(STORE.batches).delete(sessionRange(sessionId));
                transaction.objectStore(STORE.thumbs).delete(sessionRange(sessionId));
            },
        ),
        clearAllAsync: () => writeAsync(
            [STORE.sessions, STORE.files, STORE.pages, STORE.batches, STORE.thumbs, STORE.logs],
            transaction => {
                const stores = [STORE.sessions, STORE.files, STORE.pages, STORE.batches, STORE.thumbs, STORE.logs];
                for (const store of stores) {
                    transaction.objectStore(store).clear();
                }
            },
        ),
    };

    return storage;
}
