import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { isStorageSupported } from './storageSupport.js';

describe('isStorageSupported', () => {
    it('is false without IndexedDB (§2)', () => {
        // Arrange
        const scope = { indexedDB: undefined } as unknown as typeof globalThis;

        // Act & Assert
        expect(isStorageSupported(scope)).toBe(false);
    });

    it('is true with IndexedDB', () => {
        // Arrange
        const scope = { indexedDB: new IDBFactory() } as unknown as typeof globalThis;

        // Act & Assert
        expect(isStorageSupported(scope)).toBe(true);
    });
});
