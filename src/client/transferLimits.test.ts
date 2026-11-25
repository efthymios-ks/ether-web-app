import { describe, expect, it } from 'vitest';
import { AUTO_CHUNK_SIZE, resolveChunkSize, resolvePageSize, transferLimitsFor } from './transferLimits.js';

const KIB = 1024;
const MIB = 1024 * KIB;

describe('transferLimitsFor (TR-13)', () => {
    it.each([
        ['iPhone', 4, MIB, 2],
        ['iPad', 4, MIB, 2],
        ['Android', 6, 2 * MIB, 4],
        ['Phone', 6, 2 * MIB, 4],
        ['Windows', 8, 4 * MIB, 4],
        ['Mac', 8, 4 * MIB, 4],
        [undefined, 8, 4 * MIB, 4],
    ] as const)('gives %s %i pages in flight, %i-byte pages, %i files at once', (platform, inFlight, size, files) => {
        // Act
        const limits = transferLimitsFor(platform);

        // Assert
        expect(limits).toEqual({ pagesInFlight: inFlight, pageSize: size, maxAutoFiles: files });
    });

    it('resolves a page or chunk size of 0 to Auto, and keeps a chosen one', () => {
        // Arrange
        const iPhone = transferLimitsFor('iPhone');

        // Act
        const sizes = [
            resolvePageSize(0, iPhone),
            resolvePageSize(256 * KIB, iPhone),
            resolveChunkSize(0),
            resolveChunkSize(32 * KIB),
        ];

        // Assert
        expect(sizes).toEqual([MIB, 256 * KIB, AUTO_CHUNK_SIZE, 32 * KIB]);
    });
});
