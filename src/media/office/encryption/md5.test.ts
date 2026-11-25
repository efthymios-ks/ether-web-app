import { describe, expect, it } from 'vitest';
import { Md5 } from './md5.js';

function hex(bytes: Uint8Array): string {
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function md5Hex(input: string | Uint8Array): string {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;

    return hex(new Md5().update(bytes).digest());
}

describe('Md5', () => {
    it.each([
        ['', 'd41d8cd98f00b204e9800998ecf8427e'],
        ['a', '0cc175b9c0f1b6a831c399e269772661'],
        ['abc', '900150983cd24fb0d6963f7d28e17f72'],
        ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
        ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
        ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 'd174ab98d277d9f5a5611c2c9f419d9f'],
        ['1234567890'.repeat(8), '57edf4a22be3c955ac49da2e2107b67a'],
    ])('matches RFC 1321 for "%s"', (input, expected) => {
        // Act & Assert
        expect(md5Hex(input)).toBe(expected);
    });

    it('gives the same digest however the input is split', () => {
        // Arrange
        const bytes = Uint8Array.from({ length: 1000 }, (_, index) => (index * 31) % 256);
        const whole = md5Hex(bytes);

        for (const pieceSize of [1, 7, 63, 64, 65, 333]) {
            const hasher = new Md5();

            // Act
            for (let offset = 0; offset < bytes.length; offset += pieceSize) {
                hasher.update(bytes.subarray(offset, offset + pieceSize));
            }

            // Assert
            expect(hex(hasher.digest()), `${pieceSize}-byte pieces`).toBe(whole);
        }
    });

    it('pads correctly at every length around a block boundary', () => {
        // Act & Assert
        // Lengths 55, 56 and 64 change how much padding the last block needs.
        expect(md5Hex('a'.repeat(55))).toBe('ef1772b6dff9a122358552954ad0df65');
        expect(md5Hex('a'.repeat(56))).toBe('3b0c8ac703f828b04c6c197006d17218');
        expect(md5Hex('a'.repeat(64))).toBe('014842d480b571495a4a0363793f7367');
    });
});
