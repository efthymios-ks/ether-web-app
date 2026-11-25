import type { ClientStorage } from '../client/storage.js';
import type { LogStore } from '../core/logDatabaseSink.js';
import { createClientStorage } from './clientStorage.js';
import { openDatabaseAsync } from './database.js';
import { createLogStore } from './logStore.js';

// What this device keeps in IndexedDB, behind the interfaces its users know.
// `src/storage` is the only code that knows the database: its schema and upgrades (database.ts),
// its transactions and its requests.

export interface DeviceStorage {
    // The client's records: the device ID, settings, sessions, files, pages, batches and thumbnails.
    readonly client: ClientStorage;
    // The database log sink's entries (DL-12).
    readonly logs: LogStore;
    // Closes the database; neither store works after it.
    close(): void;
}

export interface StorageOptions {
    // The browser's own when left out.
    readonly indexedDb?: IDBFactory;
}

// Creates or upgrades the database first. Rejects when storage is blocked, or when another tab keeps an older
// version open.
export async function openStorageAsync(options: StorageOptions = {}): Promise<DeviceStorage> {
    return createDeviceStorage(await openDatabaseAsync(options.indexedDb));
}

export function createDeviceStorage(database: IDBDatabase): DeviceStorage {
    return {
        client: createClientStorage(database),
        logs: createLogStore(database),
        close: () => database.close(),
    };
}
