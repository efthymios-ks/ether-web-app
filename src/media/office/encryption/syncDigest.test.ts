import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesEqual, concatBytes } from './byteArrays.js';
import { digestSync } from './syncDigest.js';
import type { HashAlgorithm } from './syncDigest.js';

const NODE_NAMES: readonly (readonly [HashAlgorithm, string])[] = [
    ['MD5', 'md5'],
    ['SHA-1', 'sha1'],
    ['SHA-256', 'sha256'],
    ['SHA-384', 'sha384'],
    ['SHA-512', 'sha512'],
];

function hex(bytes: Uint8Array): string {
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

describe('digestSync', () => {
    // Lengths around each padding boundary of 64- and 128-byte blocks.
    const lengths = [0, 1, 55, 56, 63, 64, 65, 111, 112, 119, 127, 128, 129, 300];

    it.each(NODE_NAMES)('matches Node’s %s for every padding case', (algorithm, nodeName) => {
        for (const length of lengths) {
            // Arrange
            const bytes = Uint8Array.from({ length }, (_, index) => (index * 31 + length) & 0xff);

            // Act
            const digest = digestSync(algorithm, bytes);

            // Assert
            expect(hex(digest), `${length} bytes`).toBe(createHash(nodeName).update(bytes).digest('hex'));
        }
    });

    it('hashes the parts as one array', () => {
        // Arrange
        const whole = digestSync('SHA-512', Uint8Array.of(1, 2, 3, 4, 5));

        // Act
        const parts = digestSync('SHA-512', Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5));

        // Assert
        expect(parts).toEqual(whole);
    });

    it('gives the FIPS 180 answer for "abc"', () => {
        // Arrange
        const abc = new TextEncoder().encode('abc');

        // Act & Assert
        expect(hex(digestSync('SHA-1', abc))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
        expect(hex(digestSync('SHA-256', abc)))
            .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
});

describe('bytesEqual and concatBytes', () => {
    it('compare bytes and join parts in order', () => {
        // Act
        const joined = concatBytes([Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3)]);

        // Assert
        expect([...joined]).toEqual([1, 2, 3]);
        expect(bytesEqual(joined, Uint8Array.of(1, 2, 3))).toBe(true);
        expect(bytesEqual(joined, Uint8Array.of(1, 2))).toBe(false);
        expect(bytesEqual(joined, Uint8Array.of(1, 2, 4))).toBe(false);
    });
});
