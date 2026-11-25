import { describe, expect, it } from 'vitest';
import { createPairSecret, isPairSecret } from './pairSecret.js';

describe('createPairSecret', () => {
    it('makes 32 random bytes as 43 base64url characters, new each time', () => {
        // Act
        const secrets = Array.from({ length: 20 }, () => createPairSecret());

        // Assert
        expect(secrets.every(secret => /^[A-Za-z0-9_-]{43}$/.test(secret))).toBe(true);
        expect(new Set(secrets).size).toBe(20);
        expect(secrets.every(isPairSecret)).toBe(true);
    });
});

describe('isPairSecret', () => {
    it.each([
        ['too short', 'A'.repeat(42)],
        ['too long', 'A'.repeat(44)],
        ['not base64url', `${'A'.repeat(42)}+`],
        ['a device ID', '3f2a9c1e-77b0-4c1d-9a51-2b7f0e3d8c44'],
        ['not a text', 43],
        ['nothing', undefined],
    ])('refuses one that is %s', (_, value) => {
        // Act & Assert
        expect(isPairSecret(value)).toBe(false);
    });
});
