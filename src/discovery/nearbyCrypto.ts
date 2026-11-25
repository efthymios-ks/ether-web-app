import { createSha256 } from '../core/sha256.js';
import { base64UrlToBytes, bytesToBase64Url, hexToBytes, utf8Bytes } from './encoding.js';

// WebCrypto only. The room comes from the public address: every device behind it derives the same tag
// (the relays' filter) and the same AES-GCM key for presence. Messages for one device use a key from ECDH
// between throwaway P-256 keys, so others in the room can't read the pairing codes. Presence for paired devices
// only is sealed once with a random key, and that key once per paired device with the secret the two share.

const ROOM_PREFIX = 'ether-nearby-v1:';
const ROOM_KEY_SALT = 'ether-nearby-v1 room';
const ROOM_KEY_INFO = 'presence';
const DIRECT_KEY_INFO = 'ether-nearby-v1 direct';
const PAIR_KEY_SALT = 'ether-nearby-v1 pair';
const PAIR_KEY_INFO = 'presence';
const PAIR_SECRET_BYTES = 32;
const CONTENT_KEY_BYTES = 32;
// A wrapped content key: the IV, the key as base64url text, and the tag.
const WRAPPED_KEY_BYTES = 71;
const IV_BYTES = 12;
const TAG_BYTES = 16;
// An uncompressed P-256 point: 0x04, then x and y.
const PUBLIC_KEY_BYTES = 65;
const AES_GCM: AesKeyGenParams = Object.freeze({ name: 'AES-GCM', length: 256 });
const P256: EcKeyImportParams = Object.freeze({ name: 'ECDH', namedCurve: 'P-256' });

export interface RoomSecrets {
    readonly address: string;
    // Hex SHA-256 of `ether-nearby-v1:<ipv4>`.
    readonly tag: string;
    readonly key: CryptoKey;
}

export interface ExchangeKeys {
    // Base64url of the raw public key, as presence carries it.
    readonly publicKey: string;
    readonly privateKey: CryptoKey;
}

// One text sealed for several paired devices.
export interface SealedCopies {
    // The key that opens `box`, sealed once per paired device; some entries may be random filler.
    readonly keys: readonly string[];
    readonly box: string;
}

export function deriveRoomTag(address: string): string {
    return createSha256().update(utf8Bytes(`${ROOM_PREFIX}${address}`)).digestHex();
}

export async function deriveRoomAsync(address: string): Promise<RoomSecrets> {
    const material = await crypto.subtle.importKey(
        'raw',
        utf8Bytes(`${ROOM_PREFIX}${address}`),
        'HKDF',
        false,
        ['deriveKey'],
    );
    const key = await crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: utf8Bytes(ROOM_KEY_SALT), info: utf8Bytes(ROOM_KEY_INFO) },
        material,
        AES_GCM,
        false,
        ['encrypt', 'decrypt'],
    );

    return { address, tag: deriveRoomTag(address), key };
}

// Not extractable: the private key never leaves WebCrypto, and a new pair comes with each page load.
export async function createExchangeKeysAsync(): Promise<ExchangeKeys> {
    const pair = await crypto.subtle.generateKey(P256, false, ['deriveBits']);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));

    return { publicKey: bytesToBase64Url(raw), privateKey: pair.privateKey };
}

// Both sides get the same key; undefined for a key that is not a P-256 point.
export async function deriveDirectKeyAsync(
    privateKey: CryptoKey,
    peerPublicKey: string,
    roomTag: string,
): Promise<CryptoKey | undefined> {
    const raw = base64UrlToBytes(peerPublicKey);
    const salt = hexToBytes(roomTag);
    if (raw == null || raw.length !== PUBLIC_KEY_BYTES || raw[0] !== 4 || salt == null) {
        return undefined;
    }

    try {
        const peer = await crypto.subtle.importKey('raw', raw, P256, false, []);
        const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256);
        const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);

        return await crypto.subtle.deriveKey(
            { name: 'HKDF', hash: 'SHA-256', salt, info: utf8Bytes(DIRECT_KEY_INFO) },
            material,
            AES_GCM,
            false,
            ['encrypt', 'decrypt'],
        );
    } catch {
        return undefined;
    }
}

// AES-GCM with a random IV; `context` is bound as additional data, so a box can't be moved to another
// room or relabelled for another device.
export async function sealAsync(key: CryptoKey, plaintext: string, context: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: utf8Bytes(context) },
        key,
        utf8Bytes(plaintext),
    );
    const sealed = new Uint8Array(IV_BYTES + encrypted.byteLength);
    sealed.set(iv, 0);
    sealed.set(new Uint8Array(encrypted), IV_BYTES);

    return bytesToBase64Url(sealed);
}

// Undefined when the text is not a box sealed with this key and context.
export async function openSealedAsync(
    key: CryptoKey,
    sealed: string,
    context: string,
): Promise<string | undefined> {
    const bytes = base64UrlToBytes(sealed);
    if (bytes == null || bytes.length < IV_BYTES + TAG_BYTES) {
        return undefined;
    }

    try {
        const plaintext = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: utf8Bytes(context) },
            key,
            bytes.subarray(IV_BYTES),
        );

        return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
    } catch {
        return undefined;
    }
}

// The key two paired devices share for presence, from their pair secret (core/pairSecret.ts);
// undefined when the text is not one.
export async function derivePairKeyAsync(pairSecret: string): Promise<CryptoKey | undefined> {
    const secret = base64UrlToBytes(pairSecret);
    if (secret == null || secret.length !== PAIR_SECRET_BYTES) {
        return undefined;
    }

    const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);

    return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: utf8Bytes(PAIR_KEY_SALT), info: utf8Bytes(PAIR_KEY_INFO) },
        material,
        AES_GCM,
        false,
        ['encrypt', 'decrypt'],
    );
}

// Seals the text once with a random key, and that key once with each pair key. Random look-alikes fill the list
// up to `copies` and the order is shuffled, so an outsider learns neither how many devices it is for nor which
// copy is whose. `context` is bound into every seal, as in sealAsync.
export async function sealForPairsAsync(
    pairKeys: readonly CryptoKey[],
    plaintext: string,
    context: string,
    copies: number,
): Promise<SealedCopies> {
    const contentKeyBytes = crypto.getRandomValues(new Uint8Array(CONTENT_KEY_BYTES));
    const contentKey = await crypto.subtle.importKey('raw', contentKeyBytes, AES_GCM, false, ['encrypt']);
    const box = await sealAsync(contentKey, plaintext, context);
    const contentKeyText = bytesToBase64Url(contentKeyBytes);
    const keys = await Promise.all(pairKeys.map(pairKey => sealAsync(pairKey, contentKeyText, context)));
    while (keys.length < copies) {
        keys.push(bytesToBase64Url(crypto.getRandomValues(new Uint8Array(WRAPPED_KEY_BYTES))));
    }

    return { keys: shuffle(keys), box };
}

// Tries every pair key on every copy; undefined when none of them opens one, which is the usual case for
// presence meant for other devices.
export async function openFromPairAsync(
    pairKeys: readonly CryptoKey[],
    sealed: SealedCopies,
    context: string,
): Promise<string | undefined> {
    for (const pairKey of pairKeys) {
        const opened = await Promise.all(sealed.keys.map(copy => openSealedAsync(pairKey, copy, context)));
        const contentKeyText = opened.find(text => text != null);
        const plaintext = contentKeyText == null ? undefined : await openBoxAsync(contentKeyText, sealed.box, context);
        if (plaintext != null) {
            return plaintext;
        }
    }

    return undefined;
}

async function openBoxAsync(contentKeyText: string, box: string, context: string): Promise<string | undefined> {
    const contentKeyBytes = base64UrlToBytes(contentKeyText);
    if (contentKeyBytes == null || contentKeyBytes.length !== CONTENT_KEY_BYTES) {
        return undefined;
    }

    const contentKey = await crypto.subtle.importKey('raw', contentKeyBytes, AES_GCM, false, ['decrypt']);

    return openSealedAsync(contentKey, box, context);
}

// Fisher–Yates with WebCrypto randomness.
function shuffle<Item>(items: readonly Item[]): Item[] {
    const shuffled = [...items];
    const random = crypto.getRandomValues(new Uint32Array(shuffled.length));
    for (let index = shuffled.length - 1; index > 0; index--) {
        const other = (random[index] ?? 0) % (index + 1);
        const item = shuffled[index] as Item;
        shuffled[index] = shuffled[other] as Item;
        shuffled[other] = item;
    }

    return shuffled;
}
