import { describe, expect, it } from 'vitest';
import { readCompoundFile } from '../compoundFile.js';
import { buildCompoundFile } from '../testing/compoundFixtures.js';
import { buildTinyDocxAsync } from '../testing/docxFixtures.js';
import {
    buildAgileEncryptedAsync,
    buildEncryptedWorkbook,
    buildStandardEncryptedAsync,
    buildTinyXlsx,
    encryptedPackageFile,
    encryptionInfoStream,
} from '../testing/encryptionFixtures.js';
import { isZip, readPackageEncryption, readWorkbookEncryption } from './officeEncryption.js';
import type { OfficeEncryption, PasswordEncryption } from './officeEncryptionTypes.js';

function expectPassword(encryption: OfficeEncryption | undefined): PasswordEncryption {
    if (encryption?.kind !== 'password') {
        throw new Error(`Expected a password lock, got ${JSON.stringify(encryption)}.`);
    }

    return encryption;
}

describe('readPackageEncryption', () => {
    it('opens an Agile and a Standard package with the password and refuses a wrong one', async () => {
        // Arrange
        const plain = buildTinyXlsx([['Name'], ['Ada']]);
        const files = [
            await buildAgileEncryptedAsync({ password: 'pw', plain, spinCount: 10 }),
            await buildStandardEncryptedAsync({ password: 'pw', plain }),
        ];

        for (const file of files) {
            const encryption = expectPassword(readPackageEncryption(readCompoundFile(file)));

            // Act & Assert
            expect(await encryption.unlockAsync('pw')).toEqual(plain);
            expect(await encryption.unlockAsync('nope')).toBeUndefined();
        }
    });

    it('opens an encrypted DOCX to its ZIP package', async () => {
        // Arrange
        const plain = await buildTinyDocxAsync('Secret plans');
        const file = await buildAgileEncryptedAsync({ password: 'tika', plain, spinCount: 10 });
        const encryption = expectPassword(readPackageEncryption(readCompoundFile(file)));

        // Act
        const unlocked = await encryption.unlockAsync('tika');

        // Assert
        expect(encryption.scheme).toBe('Agile encryption, AES-256 with SHA-512');
        expect(unlocked).toEqual(plain);
    });

    it('says a package that decrypts to something other than a ZIP is damaged', async () => {
        // Arrange
        const file = await buildStandardEncryptedAsync({ password: 'pw', plain: Uint8Array.of(1, 2, 3) });
        const encryption = expectPassword(readPackageEncryption(readCompoundFile(file)));

        // Act & Assert
        await expect(encryption.unlockAsync('pw')).rejects.toThrow('so its encrypted data is damaged');
    });

    it('says rights management, missing details and unknown versions can’t be opened', () => {
        // Arrange
        const rightsFile = buildCompoundFile({
            '\u0009DRMContent': Uint8Array.of(1),
            'EncryptedPackage': Uint8Array.of(2),
        });
        const missingFile = buildCompoundFile({ EncryptedPackage: Uint8Array.of(2) });
        const unknownFile = encryptedPackageFile(encryptionInfoStream(3, 3, 0, new Uint8Array(8)), Uint8Array.of(1));

        // Act
        const rights = readPackageEncryption(readCompoundFile(rightsFile));
        const missing = readPackageEncryption(readCompoundFile(missingFile));
        const unknown = readPackageEncryption(readCompoundFile(unknownFile));

        // Assert
        expect(rights).toEqual({
            kind: 'unsupported',
            scheme: 'Information Rights Management',
            reason: 'It is protected with Information Rights Management, which only Office can open.',
        });
        expect(missing).toEqual({
            kind: 'unsupported',
            scheme: 'Unknown encryption',
            reason: 'Its encryption details are missing, so it can’t be decrypted.',
        });
        expect(unknown).toMatchObject({ kind: 'unsupported', scheme: 'Extensible encryption' });
    });

    it('finds nothing in a compound file without an encrypted package', () => {
        // Arrange
        const container = readCompoundFile(buildCompoundFile({ WordDocument: new Uint8Array(64) }));

        // Act & Assert
        expect(readPackageEncryption(container)).toBeUndefined();
    });
});

describe('readWorkbookEncryption', () => {
    it('finds the encryption of an XLSX and of an Excel 97–2003 workbook', async () => {
        // Arrange
        const xlsx = await buildStandardEncryptedAsync({ password: 'pw', plain: buildTinyXlsx([['A']]) });
        const xls = buildEncryptedWorkbook([['A']], 'pw', 'rc4');

        // Act & Assert
        expect(readWorkbookEncryption(xlsx)).toMatchObject({
            kind: 'password',
            scheme: 'Standard encryption, AES-128 with SHA-1',
        });
        expect(readWorkbookEncryption(xls)).toMatchObject({ kind: 'password', scheme: 'RC4 encryption' });
    });

    it('finds nothing in a plain XLSX, a plain .xls or bytes that aren’t a compound file', () => {
        // Arrange
        const plainXls = buildCompoundFile({ Workbook: Uint8Array.of(0x09, 0x08, 0, 0) });
        const signatureOnly = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0);

        // Act & Assert
        expect(readWorkbookEncryption(buildTinyXlsx([['A']]))).toBeUndefined();
        expect(readWorkbookEncryption(plainXls)).toBeUndefined();
        expect(readWorkbookEncryption(signatureOnly)).toBeUndefined();
    });
});

describe('isZip', () => {
    it('tells a ZIP file by its first bytes', () => {
        // Act & Assert
        expect(isZip(buildTinyXlsx([['A']]))).toBe(true);
        expect(isZip(Uint8Array.of(0x50, 0x4b, 0x05, 0x06))).toBe(true);
        expect(isZip(Uint8Array.of(0x50, 0x4b))).toBe(false);
        expect(isZip(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).toBe(false);
    });
});
