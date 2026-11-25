import { describe, expect, it } from 'vitest';
import { streamOf } from '../testing/compoundFixtures.js';
import { buildAgileEncryptedAsync, patternBytes } from '../testing/encryptionFixtures.js';
import { unlockAgilePackageAsync } from './agileEncryption.js';
import { readEncryptionInfo } from './encryptionInfo.js';

async function unlockAsync(file: Uint8Array, password: string): Promise<Uint8Array | undefined> {
    const info = readEncryptionInfo(streamOf(file, 'EncryptionInfo'));
    const encryptedPackage = streamOf(file, 'EncryptedPackage');
    if (info.kind !== 'agile') {
        throw new Error('Not Agile encryption.');
    }

    const input = { keyData: info.keyData, passwordKey: info.passwordKey, encryptedPackage };

    return unlockAgilePackageAsync(input, password);
}

describe('unlockAgilePackageAsync', () => {
    // Over two 4096-byte segments, so a later segment's own IV is used, and not a whole number of blocks.
    const plain = patternBytes(9000, 9);

    it('decrypts a SHA-512, AES-256 package across its segments', async () => {
        // Arrange
        const file = await buildAgileEncryptedAsync({ password: 'Correct horse', plain, hash: 'SHA512', keyBits: 256 });

        // Act
        const unlocked = await unlockAsync(file, 'Correct horse');

        // Assert
        expect(unlocked).toEqual(plain);
    });

    it('decrypts a SHA-1, AES-128 package', async () => {
        // Arrange
        const file = await buildAgileEncryptedAsync({ password: 'pw', plain, hash: 'SHA1', keyBits: 128 });

        // Act
        const unlocked = await unlockAsync(file, 'pw');

        // Assert
        expect(unlocked).toEqual(plain);
    });

    it('gives undefined for a wrong password', async () => {
        // Arrange
        const file = await buildAgileEncryptedAsync({ password: 'pw', plain: Uint8Array.of(1, 2, 3) });

        // Act & Assert
        expect(await unlockAsync(file, 'PW')).toBeUndefined();
        expect(await unlockAsync(file, '')).toBeUndefined();
    });
});
