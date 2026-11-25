import { describe, expect, it } from 'vitest';
import { streamOf } from '../testing/compoundFixtures.js';
import { buildStandardEncryptedAsync, patternBytes } from '../testing/encryptionFixtures.js';
import { readEncryptionInfo } from './encryptionInfo.js';
import { unlockStandardPackageAsync } from './standardEncryption.js';

async function unlockAsync(file: Uint8Array, password: string): Promise<Uint8Array | undefined> {
    const info = readEncryptionInfo(streamOf(file, 'EncryptionInfo'));
    const encryptedPackage = streamOf(file, 'EncryptedPackage');
    if (info.kind !== 'standard') {
        throw new Error('Not Standard encryption.');
    }

    return unlockStandardPackageAsync({ header: info.header, encryptedPackage }, password);
}

describe('unlockStandardPackageAsync', () => {
    const plain = patternBytes(1000, 4);

    it('decrypts an AES-128 and an AES-256 package to its recorded size', async () => {
        for (const keyBits of [128, 256] as const) {
            // Arrange
            const file = await buildStandardEncryptedAsync({ password: 'tika', plain, keyBits });

            // Act
            const unlocked = await unlockAsync(file, 'tika');

            // Assert
            expect(unlocked, `${keyBits} bits`).toEqual(plain);
        }
    });

    it('gives undefined for a wrong password', async () => {
        // Arrange
        const file = await buildStandardEncryptedAsync({ password: 'tika', plain });

        // Act
        const unlocked = await unlockAsync(file, 'Tika');

        // Assert
        expect(unlocked).toBeUndefined();
    });
});
