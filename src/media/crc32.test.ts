import { describe, expect, it } from 'vitest';
import { CRC32_INITIAL, crc32, crc32Update } from './crc32.js';

// The textbook CRC-32, a byte at a time, as the reference the fast one must match.
function referenceCrc32(bytes: Uint8Array): number {
    let value = 0xffffffff;
    for (const byte of bytes) {
        value ^= byte;
        for (let bit = 0; bit < 8; bit++) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        }
    }

    return ~value >>> 0;
}

function bytesOf(length: number, seed: number): Uint8Array {
    const bytes = new Uint8Array(length);
    let state = seed;
    for (let index = 0; index < length; index++) {
        state = (state * 1103515245 + 12345) >>> 0;
        bytes[index] = state >>> 24;
    }

    return bytes;
}

describe('crc32', () => {
    it('gives the standard check value for "123456789", and 0 for nothing', () => {
        // Act
        const check = crc32(new TextEncoder().encode('123456789'));
        const empty = crc32(new Uint8Array(0));

        // Assert
        expect(check).toBe(0xcbf43926);
        expect(empty).toBe(0);
    });

    it('matches a byte-at-a-time CRC for every length around the 8-byte steps', () => {
        // Arrange
        const lengths = [...Array.from({ length: 33 }, (_, length) => length), 1000, 4093, 65_537];

        // Act
        const mismatches = lengths.filter(length => {
            const bytes = bytesOf(length, length + 7);

            return crc32(bytes) !== referenceCrc32(bytes);
        });

        // Assert
        expect(mismatches).toEqual([]);
    });

    it('gives the same CRC fed in pieces of any size as in one go', () => {
        // Arrange
        const bytes = bytesOf(10_007, 99);
        const cuts = [1, 3, 8, 13, 4096, 5003];

        // Act
        const pieced = cuts.map(size => {
            let crc = CRC32_INITIAL;
            for (let start = 0; start < bytes.length; start += size) {
                crc = crc32Update(crc, bytes.subarray(start, start + size));
            }

            return crc;
        });

        // Assert
        expect(new Set(pieced)).toEqual(new Set([referenceCrc32(bytes)]));
    });
});
