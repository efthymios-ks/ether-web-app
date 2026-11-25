import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPairSecret } from '../core/pairSecret.js';
import {
    createExchangeKeysAsync,
    deriveDirectKeyAsync,
    derivePairKeyAsync,
    deriveRoomAsync,
    deriveRoomTag,
    openFromPairAsync,
    openSealedAsync,
    sealAsync,
    sealForPairsAsync,
} from './nearbyCrypto.js';

const HOME = '203.0.113.7';
const ELSEWHERE = '198.51.100.23';

describe('deriveRoomTag', () => {
    it('is the hex SHA-256 of ether-nearby-v1:<ipv4>', () => {
        // Act
        const tag = deriveRoomTag(HOME);

        // Assert
        expect(tag).toBe(createHash('sha256').update(`ether-nearby-v1:${HOME}`).digest('hex'));
    });
});

describe('deriveRoomAsync', () => {
    it('gives devices behind one address the same tag and key', async () => {
        // Arrange
        const first = await deriveRoomAsync(HOME);
        const second = await deriveRoomAsync(HOME);

        // Act
        const sealed = await sealAsync(first.key, 'hello', first.tag);
        const opened = await openSealedAsync(second.key, sealed, second.tag);

        // Assert
        expect(second.tag).toBe(first.tag);
        expect(opened).toBe('hello');
    });

    it('keeps another address out', async () => {
        // Arrange
        const home = await deriveRoomAsync(HOME);
        const elsewhere = await deriveRoomAsync(ELSEWHERE);
        const sealed = await sealAsync(home.key, 'hello', home.tag);

        // Act
        const opened = await openSealedAsync(elsewhere.key, sealed, home.tag);

        // Assert
        expect(elsewhere.tag).not.toBe(home.tag);
        expect(opened).toBeUndefined();
    });
});

describe('sealAsync and openSealedAsync', () => {
    it('uses a fresh IV each time and binds the context', async () => {
        // Arrange
        const room = await deriveRoomAsync(HOME);

        // Act
        const first = await sealAsync(room.key, 'same', 'context');
        const second = await sealAsync(room.key, 'same', 'context');
        const wrongContext = await openSealedAsync(room.key, first, 'other');

        // Assert
        expect(first).not.toBe(second);
        expect(wrongContext).toBeUndefined();
    });

    it.each([
        ['not base64url', '***'],
        ['too short', 'AAAA'],
        ['tampered', undefined],
    ])('refuses a box that is %s', async (_, box) => {
        // Arrange
        const room = await deriveRoomAsync(HOME);
        const sealed = await sealAsync(room.key, 'hello', 'context');
        const tampered = `${sealed.slice(0, -2)}${sealed.endsWith('AA') ? 'BB' : 'AA'}`;

        // Act
        const opened = await openSealedAsync(room.key, box ?? tampered, 'context');

        // Assert
        expect(opened).toBeUndefined();
    });
});

describe('deriveDirectKeyAsync', () => {
    it('gives both devices the same key and leaves a third out', async () => {
        // Arrange
        const room = await deriveRoomAsync(HOME);
        const phone = await createExchangeKeysAsync();
        const laptop = await createExchangeKeysAsync();
        const tablet = await createExchangeKeysAsync();
        const phoneKey = await deriveDirectKeyAsync(phone.privateKey, laptop.publicKey, room.tag);
        const laptopKey = await deriveDirectKeyAsync(laptop.privateKey, phone.publicKey, room.tag);
        const tabletKey = await deriveDirectKeyAsync(tablet.privateKey, phone.publicKey, room.tag);
        if (phoneKey == null || laptopKey == null || tabletKey == null) {
            throw new Error('no key');
        }

        // Act
        const sealed = await sealAsync(phoneKey, 'offer', 'phone>laptop');
        const forLaptop = await openSealedAsync(laptopKey, sealed, 'phone>laptop');
        const forTablet = await openSealedAsync(tabletKey, sealed, 'phone>laptop');

        // Assert
        expect(phone.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
        expect(forLaptop).toBe('offer');
        expect(forTablet).toBeUndefined();
    });

    it.each([
        ['not base64url', '***'],
        ['the wrong length', 'AAAA'],
        ['not a curve point', `B${'A'.repeat(86)}`],
    ])('refuses a peer key that is %s', async (_, peerKey) => {
        // Arrange
        const room = await deriveRoomAsync(HOME);
        const keys = await createExchangeKeysAsync();

        // Act
        const key = await deriveDirectKeyAsync(keys.privateKey, peerKey, room.tag);

        // Assert
        expect(key).toBeUndefined();
    });
});

describe('derivePairKeyAsync', () => {
    it('gives both holders of a pair secret the same key, and another secret another key', async () => {
        // Arrange
        const secret = createPairSecret();
        const mine = await derivePairKeyAsync(secret);
        const theirs = await derivePairKeyAsync(secret);
        const other = await derivePairKeyAsync(createPairSecret());
        if (mine == null || theirs == null || other == null) {
            throw new Error('no key');
        }

        // Act
        const sealed = await sealAsync(mine, 'hello', 'context');
        const forThem = await openSealedAsync(theirs, sealed, 'context');
        const forOther = await openSealedAsync(other, sealed, 'context');

        // Assert
        expect(forThem).toBe('hello');
        expect(forOther).toBeUndefined();
    });

    it.each([
        ['not base64url', '***'],
        ['too short', 'A'.repeat(42)],
        ['a device ID', '3f2a9c1e-77b0-4c1d-9a51-2b7f0e3d8c44'],
    ])('refuses a secret that is %s', async (_, secret) => {
        // Act
        const key = await derivePairKeyAsync(secret);

        // Assert
        expect(key).toBeUndefined();
    });
});

describe('sealForPairsAsync and openFromPairAsync', () => {
    async function pairKeysAsync(count: number): Promise<CryptoKey[]> {
        const keys = await Promise.all(Array.from({ length: count }, () => derivePairKeyAsync(createPairSecret())));

        return keys.filter(key => key != null);
    }

    it('lets every paired device open it, and nobody else', async () => {
        // Arrange
        const [first, second, third, stranger] = await pairKeysAsync(4);
        const pairKeys = [first, second, third].filter(key => key != null);

        // Act
        const sealed = await sealForPairsAsync(pairKeys, 'I am here', 'room|key', 8);
        const opened = await Promise.all(pairKeys.map(key => openFromPairAsync([key], sealed, 'room|key')));
        const forStranger = await openFromPairAsync(stranger == null ? [] : [stranger], sealed, 'room|key');
        const withNoKeys = await openFromPairAsync([], sealed, 'room|key');

        // Assert
        expect(opened).toEqual(['I am here', 'I am here', 'I am here']);
        expect(forStranger).toBeUndefined();
        expect(withNoKeys).toBeUndefined();
    });

    it('finds its copy among the keys of other pairings', async () => {
        // Arrange
        const keys = await pairKeysAsync(6);
        const sealed = await sealForPairsAsync(keys.slice(4, 5), 'for the fifth', 'context', 8);

        // Act
        const opened = await openFromPairAsync(keys, sealed, 'context');

        // Assert
        expect(opened).toBe('for the fifth');
    });

    it('always carries the same number of copies of the same size, however many devices it is for', async () => {
        // Arrange
        const keys = await pairKeysAsync(8);

        // Act
        const forNone = await sealForPairsAsync([], 'same text', 'context', 8);
        const forOne = await sealForPairsAsync(keys.slice(0, 1), 'same text', 'context', 8);
        const forAll = await sealForPairsAsync(keys, 'same text', 'context', 8);

        // Assert
        for (const sealed of [forNone, forOne, forAll]) {
            expect(sealed.keys).toHaveLength(8);
            expect(sealed.keys.every(copy => /^[A-Za-z0-9_-]{95}$/.test(copy))).toBe(true);
            expect(new Set(sealed.keys).size).toBe(8);
            expect(sealed.box).toHaveLength(forNone.box.length);
        }
    });

    it('puts the real copy anywhere among the filler', async () => {
        // Arrange
        const [key] = await pairKeysAsync(1);
        if (key == null) {
            throw new Error('no key');
        }

        const positions = new Set<number>();

        // Act
        for (let round = 0; round < 40; round++) {
            const sealed = await sealForPairsAsync([key], 'text', 'context', 8);
            const opened = await Promise.all(sealed.keys.map(copy => openSealedAsync(key, copy, 'context')));
            positions.add(opened.findIndex(value => value != null));
        }

        // Assert
        expect(positions.has(-1)).toBe(false);
        expect(positions.size).toBeGreaterThan(3);
    });

    it('binds the context, so a copy moved to another room or signer does not open', async () => {
        // Arrange
        const keys = await pairKeysAsync(1);
        const sealed = await sealForPairsAsync(keys, 'text', 'room-one|signer-one', 8);

        // Act
        const elsewhere = await openFromPairAsync(keys, sealed, 'room-two|signer-one');
        const bySomeoneElse = await openFromPairAsync(keys, sealed, 'room-one|signer-two');

        // Assert
        expect(elsewhere).toBeUndefined();
        expect(bySomeoneElse).toBeUndefined();
    });

    it('does not open a box put under another event\'s keys', async () => {
        // Arrange
        const keys = await pairKeysAsync(1);
        const first = await sealForPairsAsync(keys, 'first', 'context', 8);
        const second = await sealForPairsAsync(keys, 'second', 'context', 8);

        // Act
        const mixed = await openFromPairAsync(keys, { keys: first.keys, box: second.box }, 'context');

        // Assert
        expect(mixed).toBeUndefined();
    });
});
