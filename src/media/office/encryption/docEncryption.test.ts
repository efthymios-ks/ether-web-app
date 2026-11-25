import { describe, expect, it } from 'vitest';
import { readCompoundFile } from '../compoundFile.js';
import { buildCompoundFile, streamOf, u16 } from '../testing/compoundFixtures.js';
import { encryptDocFile, patternBytes } from '../testing/encryptionFixtures.js';
import type { BinaryScheme } from '../testing/encryptionFixtures.js';
import { readDocEncryption } from './docEncryption.js';
import type { OfficeEncryption } from './officeEncryptionTypes.js';

// Room for the larger, CryptoAPI header at the start of the table stream, as Word leaves it.
const RESERVED = 256;
const FLAGS_AT = 0x0a;
const TABLE_STREAM_FLAG = 0x0200;
const ENCRYPTED_FLAG = 0x0100;
const OBFUSCATED_FLAG = 0x8000;
const SCHEMES: readonly BinaryScheme[] = ['rc4', 'cryptoapi'];

// The start of a Word 97 FIB, its flags as given, then stand-ins for the text and the formatting; the parts
// of a .doc that its encryption touches, without anything a reader needs to show it.
function wordDocumentStream(flags: number): Uint8Array<ArrayBuffer> {
    const stream = patternBytes(1500, 1);
    stream.set([...u16(0xa5ec), ...u16(0x00c1)], 0);
    stream.set(new Uint8Array(0x20 - 4), 4);
    stream.set(u16(flags), FLAGS_AT);

    return stream;
}

function tableStream(): Uint8Array<ArrayBuffer> {
    const table = patternBytes(1200, 2);
    table.fill(0, 0, RESERVED);

    return table;
}

interface PlainDoc {
    readonly bytes: Uint8Array;
    readonly wordDocument: Uint8Array;
    readonly table: Uint8Array;
    readonly data?: Uint8Array;
}

function plainDoc(options: { readonly flags?: number; readonly withData?: boolean } = {}): PlainDoc {
    const wordDocument = wordDocumentStream(options.flags ?? TABLE_STREAM_FLAG);
    const table = tableStream();
    const data = options.withData === true ? patternBytes(700, 3) : undefined;
    const streams: Record<string, Uint8Array> = { 'WordDocument': wordDocument, '1Table': table };
    if (data != null) {
        streams['Data'] = data;
    }

    return { bytes: buildCompoundFile(streams), wordDocument, table, ...(data == null ? {} : { data }) };
}

function encryptionOf(bytes: Uint8Array, isWord6 = false): OfficeEncryption {
    return readDocEncryption({
        bytes,
        container: readCompoundFile(bytes),
        wordDocument: streamOf(bytes, 'WordDocument'),
        isWord6,
    });
}

async function unlockAsync(encryption: OfficeEncryption, password: string): Promise<Uint8Array | undefined> {
    return encryption.kind === 'password' ? encryption.unlockAsync(password) : undefined;
}

describe('readDocEncryption', () => {
    it('unlocks an RC4 and an RC4 CryptoAPI document to its plain streams', async () => {
        for (const scheme of SCHEMES) {
            // Arrange
            const plain = plainDoc({ withData: true });
            const encrypted = encryptDocFile(plain.bytes, 'tika', scheme);
            const encryption = encryptionOf(encrypted);

            // Act
            const unlocked = await unlockAsync(encryption, 'tika');

            // Assert
            expect(encryption.kind, scheme).toBe('password');
            expect(unlocked, scheme).toBeDefined();
            const unlockedBytes = unlocked ?? new Uint8Array(0);
            expect(streamOf(unlockedBytes, 'WordDocument'), scheme).toEqual(plain.wordDocument);
            const unlockedTable = streamOf(unlockedBytes, '1Table');
            expect(unlockedTable.subarray(RESERVED), scheme).toEqual(plain.table.subarray(RESERVED));
            expect(streamOf(unlockedBytes, 'Data'), scheme).toEqual(plain.data);
        }
    });

    it('leaves the FIB start in the clear and the rest encrypted', () => {
        // Arrange
        const plain = plainDoc();

        // Act
        const encrypted = streamOf(encryptDocFile(plain.bytes, 'tika'), 'WordDocument');

        // Assert
        expect(encrypted.subarray(0x20, 68)).toEqual(plain.wordDocument.subarray(0x20, 68));
        expect(encrypted.subarray(68)).not.toEqual(plain.wordDocument.subarray(68));
    });

    it('names the scheme and refuses a wrong password', async () => {
        // Arrange
        const rc4 = encryptionOf(encryptDocFile(plainDoc().bytes, 'tika', 'rc4'));
        const cryptoApi = encryptionOf(encryptDocFile(plainDoc().bytes, 'tika', 'cryptoapi'));

        // Act & Assert
        expect(rc4.scheme).toBe('RC4 encryption');
        expect(cryptoApi.scheme).toBe('RC4 CryptoAPI encryption, 128-bit key');
        expect(await unlockAsync(rc4, 'TIKA')).toBeUndefined();
        expect(await unlockAsync(cryptoApi, '')).toBeUndefined();
    });

    it('says a Word 6.0/95 file and an XOR-obfuscated file can’t be opened', () => {
        // Arrange
        const flags = TABLE_STREAM_FLAG | ENCRYPTED_FLAG;
        const word6 = plainDoc({ flags });
        const obfuscated = plainDoc({ flags: flags | OBFUSCATED_FLAG });

        // Act & Assert
        expect(encryptionOf(word6.bytes, true)).toEqual({
            kind: 'unsupported',
            scheme: 'Word 6.0/95 encryption',
            reason: 'It is a password-protected document from Word 6.0 or 95, whose encryption can’t be opened here.',
        });
        expect(encryptionOf(obfuscated.bytes)).toEqual({
            kind: 'unsupported',
            scheme: 'XOR obfuscation',
            reason: 'It is protected with the XOR obfuscation of older Word versions, which can’t be opened here.',
        });
    });

    it('says a file without its table stream, or with a header it doesn’t know, can’t be opened', () => {
        // Arrange
        const flags = TABLE_STREAM_FLAG | ENCRYPTED_FLAG;
        const noTable = buildCompoundFile({ WordDocument: wordDocumentStream(flags) });
        const unknownHeader = plainDoc({ flags });

        // Act & Assert
        expect(encryptionOf(noTable)).toEqual({
            kind: 'unsupported',
            scheme: 'Unknown encryption',
            reason: 'Its encryption header is missing, so it can’t be decrypted.',
        });
        expect(encryptionOf(unknownHeader.bytes)).toEqual({
            kind: 'unsupported',
            scheme: 'Unknown encryption (version 0.0)',
            reason: 'Its encryption header has version 0.0, which can’t be read here.',
        });
    });
});
