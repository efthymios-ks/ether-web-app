import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../client/clientTypes.js';
import type { StoredBatch, StoredFile, StoredPage, StoredThumb } from '../client/storage.js';
import type { StoredLogEntry } from '../core/logDatabaseSink.js';
import { requestAsync, transactionDoneAsync } from './database.js';
import { openStorageAsync } from './deviceStorage.js';

const NOW = Date.UTC(2026, 10, 23);

type KeyPath = string | readonly string[];

interface Schema {
    readonly version: number;
    readonly stores: ReadonlyArray<{
        readonly name: string;
        readonly keyPath: KeyPath | null;
        readonly autoIncrement: boolean;
        readonly indexes: ReadonlyArray<{ readonly name: string; readonly keyPath: KeyPath }>;
    }>;
}

// The schema the first build created, frozen here as it shipped: a device keeps what older builds wrote,
// so the opener must find it unchanged.
const SCHEMA_VERSION_1: Schema = {
    version: 1,
    stores: [
        {
            name: 'batches',
            keyPath: ['sessionId', 'batchId'],
            autoIncrement: false,
            indexes: [{ name: 'bySession', keyPath: 'sessionId' }],
        },
        {
            name: 'files',
            keyPath: ['sessionId', 'fileId', 'direction'],
            autoIncrement: false,
            indexes: [
                { name: 'byFileId', keyPath: 'fileId' },
                { name: 'bySession', keyPath: 'sessionId' },
                { name: 'bySessionState', keyPath: ['sessionId', 'state'] },
            ],
        },
        { name: 'logs', keyPath: null, autoIncrement: true, indexes: [{ name: 'byRun', keyPath: 'runId' }] },
        {
            name: 'pages',
            keyPath: ['sessionId', 'fileId', 'pageIndex'],
            autoIncrement: false,
            indexes: [{ name: 'byFile', keyPath: ['sessionId', 'fileId'] }],
        },
        { name: 'sessions', keyPath: 'sessionId', autoIncrement: false, indexes: [] },
        { name: 'settings', keyPath: null, autoIncrement: false, indexes: [] },
        { name: 'thumbs', keyPath: ['sessionId', 'fileId'], autoIncrement: false, indexes: [] },
    ],
};

// Creates `ether` as the first build's upgrade did, without the code under test.
function openAsFirstBuildAsync(indexedDb: IDBFactory): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDb.open('ether', 1);
        request.onupgradeneeded = () => {
            const database = request.result;
            database.createObjectStore('settings');
            database.createObjectStore('sessions', { keyPath: 'sessionId' });
            const files = database.createObjectStore('files', {
                keyPath: ['sessionId', 'fileId', 'direction'],
            });
            files.createIndex('bySession', 'sessionId');
            files.createIndex('byFileId', 'fileId');
            files.createIndex('bySessionState', ['sessionId', 'state']);
            const pages = database.createObjectStore('pages', {
                keyPath: ['sessionId', 'fileId', 'pageIndex'],
            });
            pages.createIndex('byFile', ['sessionId', 'fileId']);
            const batches = database.createObjectStore('batches', { keyPath: ['sessionId', 'batchId'] });
            batches.createIndex('bySession', 'sessionId');
            database.createObjectStore('thumbs', { keyPath: ['sessionId', 'fileId'] });
            const logs = database.createObjectStore('logs', { autoIncrement: true });
            logs.createIndex('byRun', 'runId');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Opens `ether` at whatever version it has, without upgrading it.
function openExistingAsync(indexedDb: IDBFactory): Promise<IDBDatabase> {
    return requestAsync(indexedDb.open('ether'));
}

function describeSchema(database: IDBDatabase): Schema {
    const names = [...database.objectStoreNames];
    const transaction = database.transaction(names, 'readonly');

    return {
        version: database.version,
        stores: names.map(name => {
            const store = transaction.objectStore(name);

            return {
                name,
                keyPath: store.keyPath,
                autoIncrement: store.autoIncrement,
                indexes: [...store.indexNames].map(indexName => ({
                    name: indexName,
                    keyPath: store.index(indexName).keyPath,
                })),
            };
        }),
    };
}

const session: SessionRecord = {
    sessionId: 's1',
    peerDeviceId: 'peer',
    peerName: 'Pixel 8',
    createdAt: NOW,
    lastConnectedAt: NOW,
    connections: [{ connectionId: 'c1', start: NOW, end: NOW + 1000, reason: 'closed' }],
    totals: { filesSent: 0, bytesSent: 0, filesReceived: 1, bytesReceived: 3 },
};

const file: StoredFile = {
    sessionId: 's1',
    fileId: 'f1',
    direction: 'in',
    name: 'IMG_2230.HEIC',
    size: 3,
    mime: 'image/heic',
    kind: 'image',
    lastModified: NOW,
    state: 'done',
    attempts: 0,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: NOW,
    hasThumbnail: true,
    hasData: true,
    queueIndex: 1,
    rootHash: 'ab'.repeat(16),
    crc32: 7,
};

const page: StoredPage = {
    sessionId: 's1',
    fileId: 'f1',
    pageIndex: 0,
    data: new Blob([new Uint8Array([1, 2, 3])]),
    hash: new Uint8Array(32).fill(9),
};

const batch: StoredBatch = {
    sessionId: 's1',
    batchId: 'b1',
    direction: 'in',
    itemCount: 1,
    totalBytes: 3,
    received: 1,
    saved: 0,
    failed: 0,
    createdAt: NOW,
};

const thumb: StoredThumb = { sessionId: 's1', fileId: 'f1', data: new Blob(['jpeg']), createdAt: NOW };

const logEntry: StoredLogEntry = { runId: 'earlier', t: 5, wall: NOW, level: 'info', cat: 'app', msg: 'started' };

// Writes one of every record as the first build's client and log sink did.
async function writeAsFirstBuildAsync(database: IDBDatabase): Promise<void> {
    const stores = ['settings', 'sessions', 'files', 'pages', 'batches', 'thumbs', 'logs'];
    const transaction = database.transaction(stores, 'readwrite');
    transaction.objectStore('settings').put('device-1', 'device');
    transaction.objectStore('settings').put({ schemaVersion: 1, deviceName: 'Pixel 8' }, 'settings');
    transaction.objectStore('sessions').put(session);
    transaction.objectStore('files').put(file);
    transaction.objectStore('pages').put(page);
    transaction.objectStore('batches').put(batch);
    transaction.objectStore('thumbs').put(thumb);
    transaction.objectStore('logs').add(logEntry);
    await transactionDoneAsync(transaction);
}

describe('openStorageAsync', () => {
    it('creates the database at version 1 with the stores and indexes it shipped with (PW-00)', async () => {
        // Arrange
        const indexedDb = new IDBFactory();

        // Act
        const storage = await openStorageAsync({ indexedDb });
        storage.close();

        // Assert
        const database = await openExistingAsync(indexedDb);
        expect(describeSchema(database)).toEqual(SCHEMA_VERSION_1);
        database.close();
    });

    it('opens a database an earlier build wrote, with its version, schema and data unchanged', async () => {
        // Arrange
        const indexedDb = new IDBFactory();
        const earlier = await openAsFirstBuildAsync(indexedDb);
        await writeAsFirstBuildAsync(earlier);
        earlier.close();

        // Act
        const storage = await openStorageAsync({ indexedDb });

        // Assert
        expect(await storage.client.readDeviceIdAsync()).toBe('device-1');
        expect(await storage.client.readSettingsAsync()).toEqual({ schemaVersion: 1, deviceName: 'Pixel 8' });
        expect(await storage.client.listSessionsAsync()).toEqual([session]);
        expect(await storage.client.listFilesAsync('s1')).toEqual([file]);
        expect(await storage.client.findFilesByFileIdAsync('f1')).toEqual([file]);
        expect(await storage.client.listFilesInStatesAsync('s1', ['done'])).toEqual([file]);
        const pages = await storage.client.readPagesAsync('s1', 'f1');
        expect(pages.map(stored => ({ ...stored, data: undefined }))).toEqual([{ ...page, data: undefined }]);
        expect(new Uint8Array(await (pages[0]?.data ?? new Blob()).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
        expect(await storage.client.listBatchesAsync('s1')).toEqual([batch]);
        const storedThumb = await storage.client.getThumbAsync('s1', 'f1');
        expect(storedThumb?.createdAt).toBe(NOW);
        expect(await storedThumb?.data.text()).toBe('jpeg');
        const { runId: _, ...entry } = logEntry;
        expect(await storage.logs.readPreviousRunAsync('this-run')).toEqual([entry]);
        storage.close();
        const reopened = await openExistingAsync(indexedDb);
        expect(describeSchema(reopened)).toEqual(SCHEMA_VERSION_1);
        reopened.close();
    });

    it('closes the database, after which its stores refuse work', async () => {
        // Arrange
        const storage = await openStorageAsync({ indexedDb: new IDBFactory() });

        // Act
        storage.close();

        // Assert
        await expect(storage.client.readDeviceIdAsync()).rejects.toMatchObject({ name: 'InvalidStateError' });
        await expect(storage.logs.clearAsync()).rejects.toMatchObject({ name: 'InvalidStateError' });
    });
});
