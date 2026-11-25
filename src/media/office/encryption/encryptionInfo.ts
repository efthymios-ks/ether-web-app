import { readUint16, readUint32 } from '../littleEndian.js';
import { AES_KEY_SIZES } from './aes.js';
import { ALGORITHM_IDS, readCryptoApiHeader } from './binaryEncryption.js';
import type { CryptoApiHeader } from './binaryEncryption.js';
import { childElement, readXmlElements } from './encryptionXml.js';
import type { XmlElement } from './encryptionXml.js';
import { unsupportedEncryption } from './officeEncryptionTypes.js';
import type { UnsupportedEncryption } from './officeEncryptionTypes.js';
import type { HashAlgorithm } from './syncDigest.js';

// The EncryptionInfo stream of an encrypted OOXML file ([MS-OFFCRYPTO] 2.3.4): Agile encryption, described in
// XML, or Standard encryption, a CryptoAPI header with AES.

// The cipher settings Agile encryption gives the package (keyData) and the password key (encryptedKey).
export interface AgileCipher {
    readonly saltValue: Uint8Array;
    readonly hashAlgorithm: HashAlgorithm;
    readonly hashSize: number;
    readonly blockSize: number;
    readonly keyBits: number;
}

export interface AgilePasswordKey extends AgileCipher {
    readonly spinCount: number;
    readonly encryptedVerifierHashInput: Uint8Array;
    readonly encryptedVerifierHashValue: Uint8Array;
    readonly encryptedKeyValue: Uint8Array;
}

export type EncryptionInfo =
    | {
        readonly kind: 'agile';
        readonly scheme: string;
        readonly keyData: AgileCipher;
        readonly passwordKey: AgilePasswordKey;
    }
    | { readonly kind: 'standard'; readonly scheme: string; readonly header: CryptoApiHeader }
    | UnsupportedEncryption;

const FLAGS = Object.freeze({
    aes: 0x20,
    agile: 0x40,
});

const HASH_ALGORITHMS: ReadonlyMap<string, HashAlgorithm> = new Map<string, HashAlgorithm>([
    ['SHA1', 'SHA-1'],
    ['SHA256', 'SHA-256'],
    ['SHA384', 'SHA-384'],
    ['SHA512', 'SHA-512'],
    ['MD5', 'MD5'],
]);

// The key size each Standard encryption AES algorithm ID stands for.
export const STANDARD_AES_BITS: ReadonlyMap<number, number> = new Map([
    [ALGORITHM_IDS.aes128, 128],
    [ALGORITHM_IDS.aes192, 192],
    [ALGORITHM_IDS.aes256, 256],
]);

const PASSWORD_ENCRYPTOR = 'http://schemas.microsoft.com/office/2006/keyEncryptor/password';
const AGILE_XML_AT = 8;
// Office saves with 100,000 rounds. Spin counts past ten times that are refused, so a crafted file can't keep a phone
// hashing on the page for minutes: each try runs on the main thread, about a second per 100,000 rounds on a phone.
const MAX_SPIN_COUNT = 1_000_000;
const AES_BLOCK_BYTES = 16;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function readEncryptionInfo(bytes: Uint8Array): EncryptionInfo {
    const major = readUint16(bytes, 0);
    const minor = readUint16(bytes, 2);
    const flags = readUint32(bytes, 4);
    const version = `${major}.${minor}`;
    if (major === 4 && minor === 4 && (flags & FLAGS.agile) !== 0) {
        return readAgileInfo(bytes.subarray(AGILE_XML_AT));
    }

    if (minor === 2 && major >= 2 && major <= 4) {
        return readStandardInfo(bytes, flags);
    }

    if (minor === 3 && (major === 3 || major === 4)) {
        return unsupportedEncryption(
            'Extensible encryption',
            'It is encrypted by a third-party encryption provider, which only Office with that provider can open.',
        );
    }

    return unsupportedEncryption(
        `Unknown encryption (version ${version})`,
        `Its encryption has version ${version}, which can’t be read here.`,
    );
}

function readStandardInfo(bytes: Uint8Array, flags: number): EncryptionInfo {
    const header = readCryptoApiHeader(bytes, 4);
    if (header == null) {
        return unsupportedEncryption('Standard encryption', 'Its encryption header is damaged.');
    }

    const algorithmBits = STANDARD_AES_BITS.get(header.algorithmId) ?? 0;
    if ((flags & FLAGS.aes) === 0 || algorithmBits === 0) {
        return unsupportedEncryption(
            'Standard encryption',
            'It is encrypted with a cipher other than AES, which can’t be decrypted here.',
        );
    }

    // The header's own key size wins; 0 means the size the algorithm stands for.
    const keyBits = header.keyBits === 0 ? algorithmBits : header.keyBits;
    const scheme = `Standard encryption, AES-${keyBits} with SHA-1`;
    if (!AES_KEY_SIZES.has(keyBits / 8)) {
        const reason = `It is encrypted with ${keyBits}-bit AES, which the browser can’t decrypt.`;

        return unsupportedEncryption(scheme, reason);
    }

    return { kind: 'standard', scheme, header };
}

function readAgileInfo(xmlBytes: Uint8Array): EncryptionInfo {
    const root = readXmlElements(new TextDecoder('utf-8').decode(xmlBytes));
    if (root == null) {
        return unsupportedEncryption('Agile encryption', 'Its encryption description can’t be read.');
    }

    const keyDataElement = childElement(root, 'keyData');
    const encryptors = childElement(root, 'keyEncryptors')?.children ?? [];
    const passwordElement = encryptors
        .filter(encryptor => encryptor.attributes.get('uri') === PASSWORD_ENCRYPTOR)
        .map(encryptor => childElement(encryptor, 'encryptedKey'))
        .find(element => element != null);
    if (keyDataElement == null) {
        return unsupportedEncryption('Agile encryption', 'Its encryption description is incomplete.');
    }

    if (passwordElement == null) {
        return unsupportedEncryption(
            'Agile encryption with a certificate',
            'It is encrypted for a digital certificate rather than a password, so it can’t be opened here.',
        );
    }

    const keyData = readCipher(keyDataElement);
    const passwordCipher = readCipher(passwordElement);
    const problem = cipherProblem(keyDataElement, keyData) ?? cipherProblem(passwordElement, passwordCipher);
    if (problem != null || keyData == null || passwordCipher == null) {
        return unsupportedEncryption('Agile encryption', problem ?? 'Its encryption description is incomplete.');
    }

    const scheme = `Agile encryption, AES-${keyData.keyBits} with ${keyData.hashAlgorithm}`;
    const spinCount = Number(passwordElement.attributes.get('spinCount'));
    if (!Number.isInteger(spinCount) || spinCount < 0 || spinCount > MAX_SPIN_COUNT) {
        return unsupportedEncryption(scheme, 'Its password hashing settings are out of range.');
    }

    const encryptedVerifierHashInput = base64Bytes(passwordElement.attributes.get('encryptedVerifierHashInput'));
    const encryptedVerifierHashValue = base64Bytes(passwordElement.attributes.get('encryptedVerifierHashValue'));
    const encryptedKeyValue = base64Bytes(passwordElement.attributes.get('encryptedKeyValue'));
    // Without these, every password would look wrong.
    const values = [encryptedVerifierHashInput, encryptedVerifierHashValue, encryptedKeyValue];
    if (values.some(value => value.length === 0)) {
        return unsupportedEncryption(scheme, 'Its encryption description is incomplete.');
    }

    return {
        kind: 'agile',
        scheme,
        keyData,
        passwordKey: {
            ...passwordCipher,
            spinCount,
            encryptedVerifierHashInput,
            encryptedVerifierHashValue,
            encryptedKeyValue,
        },
    };
}

function readCipher(element: XmlElement): AgileCipher | undefined {
    const hashAlgorithm = HASH_ALGORITHMS.get(element.attributes.get('hashAlgorithm') ?? '');
    const numbers = ['hashSize', 'blockSize', 'keyBits'].map(name => Number(element.attributes.get(name)));
    const [hashSize = 0, blockSize = 0, keyBits = 0] = numbers;
    if (hashAlgorithm == null || numbers.some(value => !Number.isInteger(value) || value <= 0)) {
        return undefined;
    }

    const saltValue = base64Bytes(element.attributes.get('saltValue'));

    return { saltValue, hashAlgorithm, hashSize, blockSize, keyBits };
}

// Why a cipher the description names can't be used, or undefined when it can.
function cipherProblem(element: XmlElement, cipher: AgileCipher | undefined): string | undefined {
    const algorithm = element.attributes.get('cipherAlgorithm') ?? '';
    const chaining = element.attributes.get('cipherChaining') ?? '';
    const hash = element.attributes.get('hashAlgorithm');
    if (algorithm !== 'AES') {
        const named = algorithm === '' ? 'an unnamed cipher' : algorithm;

        return `It is encrypted with ${named}, which can’t be decrypted here.`;
    }

    if (chaining !== 'ChainingModeCBC') {
        return 'It uses a cipher mode other than CBC, which can’t be decrypted here.';
    }

    if (HASH_ALGORITHMS.get(hash ?? '') == null) {
        return `It uses the hash ${hash ?? '(none)'}, which can’t be computed here.`;
    }

    if (cipher == null) {
        return 'Its encryption settings are out of range.';
    }

    if (!AES_KEY_SIZES.has(cipher.keyBits / 8)) {
        return `It is encrypted with ${cipher.keyBits}-bit AES, which the browser can’t decrypt.`;
    }

    if (cipher.blockSize !== AES_BLOCK_BYTES || cipher.saltValue.length === 0) {
        return 'Its encryption settings are out of range.';
    }

    return undefined;
}

// The bytes of a Base64 value; none for a missing or broken one.
export function base64Bytes(value: string | undefined): Uint8Array {
    const text = (value ?? '').replace(/\s+/g, '');
    if (!BASE64.test(text)) {
        return new Uint8Array(0);
    }

    try {
        return Uint8Array.from(atob(text), character => character.charCodeAt(0));
    } catch {
        return new Uint8Array(0);
    }
}
