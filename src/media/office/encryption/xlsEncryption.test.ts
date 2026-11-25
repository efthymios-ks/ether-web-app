import { describe, expect, it, vi } from 'vitest';
import { readCompoundFile } from '../compoundFile.js';
import { sheetJsWorkbookParser } from '../sheetJs.js';
import { buildCompoundFile, streamOf } from '../testing/compoundFixtures.js';
import { buildEncryptedWorkbook } from '../testing/encryptionFixtures.js';
import type { WorkbookScheme } from '../testing/encryptionFixtures.js';
import type { OfficeEncryption } from './officeEncryptionTypes.js';
import { readWorkbook } from '../workbookReader.js';
import { readXlsEncryption } from './xlsEncryption.js';

const ROWS = [['Name', 'Age'], ['Ada', 36], ['Alan', 41]];
const SCHEMES: readonly WorkbookScheme[] = ['rc4', 'cryptoapi', 'xor'];

function encryptionOf(bytes: Uint8Array): OfficeEncryption | undefined {
    return readXlsEncryption(bytes, readCompoundFile(bytes));
}

async function unlockAsync(
    encryption: OfficeEncryption | undefined,
    password: string,
): Promise<Uint8Array | undefined> {
    return encryption?.kind === 'password' ? encryption.unlockAsync(password) : undefined;
}

// The first sheet's name and rows as the workbook reader in use reads them.
function firstSheetOf(bytes: Uint8Array): { readonly name: string | undefined; readonly rows: unknown[] } {
    const sheet = readWorkbook(bytes, sheetJsWorkbookParser).sheets[0];
    const rows = (sheet?.rows ?? []).map(row => row.map(cell => cell?.text ?? ''));

    return { name: sheet?.name, rows };
}

describe('readXlsEncryption', () => {
    it('unlocks RC4, RC4 CryptoAPI and XOR workbooks into ones that read without complaint', async () => {
        // Arrange
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        for (const scheme of SCHEMES) {
            const encryption = encryptionOf(buildEncryptedWorkbook(ROWS, 'abc', scheme));

            // Act
            const plain = await unlockAsync(encryption, 'abc');

            // Assert
            const sheet = firstSheetOf(plain ?? new Uint8Array(0));
            expect(sheet.name, scheme).toBe('Data');
            expect(sheet.rows, scheme).toEqual([['Name', 'Age'], ['Ada', '36'], ['Alan', '41']]);
        }

        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
    });

    it('names each scheme and refuses a wrong password', async () => {
        // Arrange
        const names: Readonly<Record<WorkbookScheme, string>> = {
            rc4: 'RC4 encryption',
            cryptoapi: 'RC4 CryptoAPI encryption, 128-bit key',
            xor: 'XOR obfuscation',
        };

        for (const scheme of SCHEMES) {
            // Act
            const encryption = encryptionOf(buildEncryptedWorkbook(ROWS, 'abc', scheme));

            // Assert
            expect(encryption?.scheme).toBe(names[scheme]);
            expect(await unlockAsync(encryption, 'abd'), scheme).toBeUndefined();
        }
    });

    it('unlocks again after a right and a wrong password, as asking again does', async () => {
        for (const scheme of SCHEMES) {
            // Arrange
            const encryption = encryptionOf(buildEncryptedWorkbook(ROWS, 'abc', scheme));

            // Act
            const attempts = [
                await unlockAsync(encryption, 'abc'),
                await unlockAsync(encryption, 'nope'),
                await unlockAsync(encryption, 'abc'),
            ];

            // Assert
            expect(attempts.map(attempt => attempt != null), scheme).toEqual([true, false, true]);
        }
    });

    it('turns FILEPASS into a record readers skip, keeping every stream position', async () => {
        // Arrange
        const encrypted = buildEncryptedWorkbook(ROWS, 'abc', 'rc4');
        const secondRecordType = (stream: Uint8Array): number => {
            const firstSize = (stream[2] ?? 0) | ((stream[3] ?? 0) << 8);

            return (stream[4 + firstSize] ?? 0) | ((stream[5 + firstSize] ?? 0) << 8);
        };

        // Act
        const plain = await unlockAsync(encryptionOf(encrypted), 'abc');

        // Assert
        const before = streamOf(encrypted, 'Workbook');
        const after = streamOf(plain ?? new Uint8Array(0), 'Workbook');
        expect(after.length).toBe(before.length);
        expect(secondRecordType(before)).toBe(0x002f);
        expect(secondRecordType(after)).toBe(0x00e2);
    });

    it('finds nothing in a workbook without FILEPASS', () => {
        // Arrange
        const plain = buildCompoundFile({ Workbook: Uint8Array.of(0x09, 0x08, 2, 0, 0, 6, 0x0a, 0, 0, 0) });

        // Act & Assert
        expect(encryptionOf(plain)).toBeUndefined();
    });

    it('says an Excel 5.0/95 workbook and an unknown encryption type can’t be opened', () => {
        // Arrange
        const bof = (version: number): number[] => [0x09, 0x08, 4, 0, version & 0xff, version >>> 8, 0x05, 0x00];
        const biff5 = buildCompoundFile({ Book: Uint8Array.of(...bof(0x0500), 0x2f, 0x00, 4, 0, 1, 2, 3, 4) });
        const unknownType = buildCompoundFile({ Workbook: Uint8Array.of(...bof(0x0600), 0x2f, 0x00, 2, 0, 7, 0) });

        // Act & Assert
        expect(encryptionOf(biff5)).toEqual({
            kind: 'unsupported',
            scheme: 'Excel 5.0/95 encryption',
            reason: 'It is a password-protected workbook from Excel 5.0 or 95, '
                + 'whose encryption can’t be opened here.',
        });
        expect(encryptionOf(unknownType)).toEqual({
            kind: 'unsupported',
            scheme: 'Unknown encryption',
            reason: 'Its encryption type 7 can’t be read here.',
        });
    });
});
