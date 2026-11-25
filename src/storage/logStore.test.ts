import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { StoredLogEntry } from '../core/logDatabaseSink.js';
import { STORE, openDatabaseAsync, requestAsync } from './database.js';
import { openStorageAsync } from './deviceStorage.js';

const NOW = Date.UTC(2026, 10, 23);

function entry(runId: string, msg: string): StoredLogEntry {
    return { runId, t: 0, wall: NOW, level: 'info', cat: 'app', msg };
}

async function countStoredAsync(indexedDb: IDBFactory): Promise<number> {
    const database = await openDatabaseAsync(indexedDb);
    const count = await requestAsync(database.transaction(STORE.logs, 'readonly').objectStore(STORE.logs).count());
    database.close();

    return count;
}

describe('createLogStore', () => {
    it('keeps the newest entries of a run when trimming it, and leaves other runs alone', async () => {
        // Arrange
        const indexedDb = new IDBFactory();
        const { logs } = await openStorageAsync({ indexedDb });
        await logs.appendAsync([entry('earlier', '0')]);
        await logs.appendAsync(['1', '2', '3', '4', '5'].map(msg => entry('earlier', msg)));
        await logs.appendAsync([entry('current', 'now')]);

        // Act
        await logs.trimRunAsync('earlier', 3);

        // Assert
        expect(await countStoredAsync(indexedDb)).toBe(4);
        expect((await logs.readPreviousRunAsync('current')).map(stored => stored.msg)).toEqual(['3', '4', '5']);
    });

    it('returns the newest run before this one without its run ID, and deletes older runs (DL-12)', async () => {
        // Arrange
        const indexedDb = new IDBFactory();
        const { logs } = await openStorageAsync({ indexedDb });
        await logs.appendAsync([entry('first', 'a'), entry('first', 'b')]);
        await logs.appendAsync([entry('second', 'c')]);
        await logs.appendAsync([entry('third', 'd')]);

        // Act
        const previous = await logs.readPreviousRunAsync('third');

        // Assert
        expect(previous).toEqual([{ t: 0, wall: NOW, level: 'info', cat: 'app', msg: 'c' }]);
        expect(await countStoredAsync(indexedDb)).toBe(2);
    });

    it('returns nothing on a first run', async () => {
        // Arrange
        const { logs } = await openStorageAsync({ indexedDb: new IDBFactory() });
        await logs.appendAsync([entry('current', 'now')]);

        // Act
        const previous = await logs.readPreviousRunAsync('current');

        // Assert
        expect(previous).toEqual([]);
    });

    it('clears every run', async () => {
        // Arrange
        const indexedDb = new IDBFactory();
        const { logs } = await openStorageAsync({ indexedDb });
        await logs.appendAsync([entry('first', 'a'), entry('second', 'b')]);

        // Act
        await logs.clearAsync();

        // Assert
        expect(await countStoredAsync(indexedDb)).toBe(0);
    });
});
