import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { StoredPage } from '../client/storage.js';
import { STORE, openDatabaseAsync, requestAsync, transactionDoneAsync } from './database.js';
import type { StoreName } from './database.js';
import { createDeviceStorage } from './deviceStorage.js';
import type { DeviceStorage } from './deviceStorage.js';

// Test support only: one device's storage in memory, with the real schema, upgrades and transactions
// (fake-indexeddb, which also gives Node the browser's IndexedDB globals).
// Opening a disk again, as a reload does, finds what was written on it.

// The stores that hold file data: the writes a full device refuses.
const DATA_STORES: readonly string[] = Object.freeze([STORE.pages, STORE.thumbs]);

export interface SlowWrites {
    // Read-write transactions over exactly these stores (one, or the full list) report completion
    // `delayMs` late, the data already written: the slow writes of a phone, so other work happens
    // while one is in flight.
    readonly stores: StoreName | readonly StoreName[];
    readonly delayMs: number;
}

export interface PageKey {
    readonly sessionId: string;
    readonly fileId: string;
    readonly pageIndex: number;
}

export interface MemoryDisk {
    // While true the device is full, as when the browser's quota is reached (PW-08): a read-write
    // transaction that puts a page or a thumbnail aborts with QuotaExceededError and writes nothing.
    // Other records still save.
    isFull: boolean;
    openAsync(slowWrites?: SlowWrites): Promise<DeviceStorage>;
    // The stored pages of a session, those no file record points to included.
    countPagesAsync(sessionId: string): Promise<number>;
    // Writes `change(page)` over one stored page, or deletes the page when it returns undefined:
    // a page damaged or lost.
    changePageAsync(key: PageKey, change: (page: StoredPage) => StoredPage | undefined): Promise<void>;
}

export function createMemoryDisk(): MemoryDisk {
    const indexedDb = new IDBFactory();
    let latest: IDBDatabase | undefined;
    const databaseAsync = async (): Promise<IDBDatabase> => {
        latest ??= await openDatabaseAsync(indexedDb);

        return latest;
    };

    const disk: MemoryDisk = {
        isFull: false,
        openAsync: async slowWrites => {
            const database = await openDatabaseAsync(indexedDb);
            latest = database;

            return createDeviceStorage(simulateDisk(database, { slowWrites, isFull: () => disk.isFull }));
        },
        countPagesAsync: async sessionId => {
            const transaction = (await databaseAsync()).transaction(STORE.pages, 'readonly');
            const session = IDBKeyRange.bound([sessionId], [sessionId, []]);

            return requestAsync(transaction.objectStore(STORE.pages).count(session));
        },
        changePageAsync: async (key, change) => {
            const transaction = (await databaseAsync()).transaction(STORE.pages, 'readwrite');
            const pages = transaction.objectStore(STORE.pages);
            const storedKey = [key.sessionId, key.fileId, key.pageIndex];
            const page = await requestAsync(pages.get(storedKey)) as StoredPage;
            const changed = change(page);
            if (changed) {
                pages.put(changed);
            } else {
                pages.delete(storedKey);
            }

            await transactionDoneAsync(transaction);
        },
    };

    return disk;
}

interface DiskBehaviour {
    readonly slowWrites: SlowWrites | undefined;
    isFull(): boolean;
}

function storeList(stores: string | readonly string[]): string {
    return [...(typeof stores === 'string' ? [stores] : stores)].sort().join(',');
}

// The database as this disk behaves: some writes slow to complete, and data refused while it is full.
function simulateDisk(database: IDBDatabase, behaviour: DiskBehaviour): IDBDatabase {
    return new Proxy(database, {
        get: (target, property) => {
            if (property !== 'transaction') {
                return boundTo(target, Reflect.get(target, property, target));
            }

            return (stores: string | string[], mode?: IDBTransactionMode) => {
                const transaction = target.transaction(stores, mode);
                if (mode !== 'readwrite') {
                    return transaction;
                }

                return simulateWrites(transaction, storeList(stores), behaviour);
            };
        },
    });
}

function simulateWrites(transaction: IDBTransaction, stores: string, behaviour: DiskBehaviour): IDBTransaction {
    const { slowWrites } = behaviour;
    const delayMs = slowWrites != null && storeList(slowWrites.stores) === stores
        ? slowWrites.delayMs
        : undefined;
    let quotaError: DOMException | undefined;
    // A browser fails the whole transaction once it can't commit; the calls queued with this one go with it.
    const refuse = (): void => {
        if (quotaError != null) {
            return;
        }

        quotaError = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        queueMicrotask(() => transaction.abort());
    };

    return new Proxy(transaction, {
        set: (inner, key, value: unknown) => {
            if (delayMs != null && key === 'oncomplete' && typeof value === 'function') {
                const onComplete = value as (event: Event) => void;
                inner.oncomplete = event => setTimeout(() => onComplete.call(inner, event), delayMs);

                return true;
            }

            return Reflect.set(inner, key, value, inner);
        },
        get: (inner, key) => {
            if (key === 'error') {
                return quotaError ?? inner.error;
            }

            if (key === 'objectStore') {
                return (name: string) => {
                    const store = inner.objectStore(name);

                    return DATA_STORES.includes(name) ? refusingWhenFull(store, behaviour, refuse) : store;
                };
            }

            return boundTo(inner, Reflect.get(inner, key, inner));
        },
    });
}

function refusingWhenFull(store: IDBObjectStore, behaviour: DiskBehaviour, refuse: () => void): IDBObjectStore {
    return new Proxy(store, {
        get: (inner, key) => {
            const value = boundTo(inner, Reflect.get(inner, key, inner));
            if ((key !== 'put' && key !== 'add') || typeof value !== 'function') {
                return value;
            }

            const write = value as (...values: unknown[]) => IDBRequest;

            return (...values: unknown[]) => {
                if (behaviour.isFull()) {
                    refuse();
                }

                return write(...values);
            };
        },
    });
}

// A method read through a proxy runs on the real object, as IndexedDB requires.
function boundTo(owner: object, value: unknown): unknown {
    return typeof value === 'function' ? (value as (...values: unknown[]) => unknown).bind(owner) : value;
}
