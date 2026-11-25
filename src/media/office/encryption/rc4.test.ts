import { describe, expect, it } from 'vitest';
import { Rc4 } from './rc4.js';

function text(value: string): Uint8Array {
    return new TextEncoder().encode(value);
}

function hex(bytes: Uint8Array): string {
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

describe('Rc4', () => {
    it('encrypts the published test vectors', () => {
        // Act & Assert
        expect(hex(new Rc4(text('Key')).apply(text('Plaintext')))).toBe('BBF316E8D940AF0AD3');
        expect(hex(new Rc4(text('Wiki')).apply(text('pedia')))).toBe('1021BF0420');
        expect(hex(new Rc4(text('Secret')).apply(text('Attack at dawn')))).toBe('45A01F645FC35B383552544B9BF5');
    });

    it('gives the RFC 6229 keystream for a 40-bit key', () => {
        // Act
        const keystream = new Rc4(Uint8Array.of(1, 2, 3, 4, 5)).apply(new Uint8Array(8));

        // Assert
        expect(hex(keystream)).toBe('B2396305F03DC027');
    });

    it('decrypts with the same key', () => {
        // Arrange
        const encrypted = new Rc4(text('Key')).apply(text('Plaintext'));

        // Act
        const decrypted = new Rc4(text('Key')).apply(encrypted.slice());

        // Assert
        expect(new TextDecoder().decode(decrypted)).toBe('Plaintext');
    });

    it('refuses an empty key', () => {
        // Act & Assert
        expect(() => new Rc4(new Uint8Array(0))).toThrow('An RC4 key needs at least one byte.');
    });
});
