import { describe, expect, it } from 'vitest';
import { streamOf } from '../testing/compoundFixtures.js';
import {
    buildAgileEncryptedAsync,
    buildStandardEncryptedAsync,
    encryptionInfoStream,
} from '../testing/encryptionFixtures.js';
import { base64Bytes, readEncryptionInfo } from './encryptionInfo.js';

const PASSWORD_ENCRYPTOR = 'http://schemas.microsoft.com/office/2006/keyEncryptor/password';

function agileXml(keyData: string, encryptors: string): Uint8Array {
    const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption"',
        ' xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password">',
        `<keyData ${keyData}/>`,
        `<keyEncryptors>${encryptors}</keyEncryptors>`,
        '</encryption>',
    ].join('');

    return encryptionInfoStream(4, 4, 0x40, new TextEncoder().encode(xml));
}

const AES_256 = [
    'saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES"',
    'cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="AAECAwQFBgcICQoLDA0ODw=="',
].join(' ');

// A password key encryptor with the cipher settings given and a spin count.
function passwordInfo(keyData: string, spinCount = 10): Uint8Array {
    return agileXml(keyData, [
        `<keyEncryptor uri="${PASSWORD_ENCRYPTOR}">`,
        `<p:encryptedKey spinCount="${spinCount}" ${AES_256}/>`,
        '</keyEncryptor>',
    ].join(''));
}

describe('readEncryptionInfo', () => {
    it('reads Agile encryption with its password key', async () => {
        // Arrange
        const file = await buildAgileEncryptedAsync({ password: 'pw', plain: Uint8Array.of(1), spinCount: 7 });

        // Act
        const info = readEncryptionInfo(streamOf(file, 'EncryptionInfo'));

        // Assert
        expect(info.kind).toBe('agile');
        expect(info.scheme).toBe('Agile encryption, AES-256 with SHA-512');
        expect(info.kind === 'agile' && info.passwordKey).toMatchObject({
            spinCount: 7,
            hashAlgorithm: 'SHA-512',
            keyBits: 256,
            hashSize: 64,
        });
    });

    it('reads Standard encryption', async () => {
        // Arrange
        const file = await buildStandardEncryptedAsync({ password: 'pw', plain: Uint8Array.of(1), keyBits: 256 });

        // Act
        const info = readEncryptionInfo(streamOf(file, 'EncryptionInfo'));

        // Assert
        expect(info).toMatchObject({ kind: 'standard', scheme: 'Standard encryption, AES-256 with SHA-1' });
    });

    it('says extensible encryption and unknown versions can’t be opened', () => {
        // Act
        const extensible = readEncryptionInfo(encryptionInfoStream(4, 3, 0, new Uint8Array(16)));
        const unknown = readEncryptionInfo(encryptionInfoStream(9, 9, 0, new Uint8Array(16)));

        // Assert
        expect(extensible).toMatchObject({ kind: 'unsupported', scheme: 'Extensible encryption' });
        expect(unknown).toEqual({
            kind: 'unsupported',
            scheme: 'Unknown encryption (version 9.9)',
            reason: 'Its encryption has version 9.9, which can’t be read here.',
        });
    });

    it('says a certificate-only file, another cipher, mode or hash, AES-192 or bad XML can’t be opened', () => {
        // Arrange
        const certificate = agileXml(
            AES_256,
            '<keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"/>',
        );
        const brokenXml = encryptionInfoStream(4, 4, 0x40, new TextEncoder().encode('<encryption'));

        // Act & Assert
        expect(readEncryptionInfo(certificate)).toEqual({
            kind: 'unsupported',
            scheme: 'Agile encryption with a certificate',
            reason: 'It is encrypted for a digital certificate rather than a password, so it can’t be opened here.',
        });
        expect(readEncryptionInfo(passwordInfo(AES_256.replace('"AES"', '"3DES"')))).toMatchObject({
            kind: 'unsupported',
            reason: 'It is encrypted with 3DES, which can’t be decrypted here.',
        });
        expect(readEncryptionInfo(passwordInfo(AES_256.replace('ChainingModeCBC', 'ChainingModeCFB')))).toMatchObject({
            reason: 'It uses a cipher mode other than CBC, which can’t be decrypted here.',
        });
        expect(readEncryptionInfo(passwordInfo(AES_256.replace('keyBits="256"', 'keyBits="192"')))).toMatchObject({
            reason: 'It is encrypted with 192-bit AES, which the browser can’t decrypt.',
        });
        expect(readEncryptionInfo(passwordInfo(AES_256.replace('SHA512', 'WHIRLPOOL')))).toMatchObject({
            reason: 'It uses the hash WHIRLPOOL, which can’t be computed here.',
        });
        expect(readEncryptionInfo(brokenXml)).toEqual({
            kind: 'unsupported',
            scheme: 'Agile encryption',
            reason: 'Its encryption description can’t be read.',
        });
    });

    it('refuses a spin count past ten times what Office saves with, and takes one up to it', () => {
        // Act
        const tooMany = readEncryptionInfo(passwordInfo(AES_256, 1_000_001));
        const atTheLimit = readEncryptionInfo(passwordInfo(AES_256, 1_000_000));

        // Assert
        expect(tooMany).toMatchObject({ kind: 'unsupported', reason: 'Its password hashing settings are out of range.' });
        // This test key has no encrypted values, so it is refused later, for that and not for its spin count.
        expect(atTheLimit).not.toMatchObject({ reason: 'Its password hashing settings are out of range.' });
    });

    it('says a password key without its verifier and key values is incomplete', () => {
        // Act
        const info = readEncryptionInfo(passwordInfo(AES_256));

        // Assert
        expect(info).toEqual({
            kind: 'unsupported',
            scheme: 'Agile encryption, AES-256 with SHA-512',
            reason: 'Its encryption description is incomplete.',
        });
    });
});

describe('base64Bytes', () => {
    it('reads Base64, and gives no bytes for a missing or broken value', () => {
        // Act & Assert
        expect([...base64Bytes('AAEC/w==')]).toEqual([0, 1, 2, 255]);
        expect([...base64Bytes(' AAEC\n/w== ')]).toEqual([0, 1, 2, 255]);
        expect(base64Bytes(undefined)).toHaveLength(0);
        expect(base64Bytes('AAE')).toHaveLength(0);
        expect(base64Bytes('AA*C')).toHaveLength(0);
    });
});
