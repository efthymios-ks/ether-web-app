import { describe, expect, it } from 'vitest';
import { looksLikeText, looksLikeTextFileAsync, mayBeText, TEXT_SNIFF_BYTES } from './textSniff.js';

function utf8(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

// The start of a PNG, a ZIP and a PDF with a binary comment line, as real files have them.
const PNG = Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
);
const ZIP = Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00);
const GREEK_1253 = Uint8Array.of(0xca, 0xe1, 0xeb, 0xe7, 0xec, 0xdd, 0xf1, 0xe1);

describe('looksLikeText', () => {
    it('takes valid UTF-8 for text: plain, Greek, JSON, a script', () => {
        // Arrange
        const samples = ['FROM node:22\nRUN npm ci\n', 'Καλημέρα κόσμε', '{"a": [1, 2, 3]}', '#!/bin/sh\necho "€"\n'];

        // Act
        const answers = samples.map(sample => looksLikeText(utf8(sample)));

        // Assert
        expect(answers).toEqual([true, true, true, true]);
    });

    it('takes UTF-16 behind a byte order mark for text, NUL bytes and all', () => {
        // Act & Assert
        expect(looksLikeText(Uint8Array.of(0xff, 0xfe, 0x41, 0x00, 0x42, 0x00))).toBe(true);
        expect(looksLikeText(Uint8Array.of(0xfe, 0xff, 0x00, 0x41, 0x00, 0x42))).toBe(true);
    });

    it('rejects binary data: NUL bytes, or bytes that are no UTF-8', () => {
        // Act
        const answers = [PNG, ZIP, GREEK_1253, Uint8Array.of(0x41, 0x00, 0x42)].map(sample => looksLikeText(sample));

        // Assert
        expect(answers).toEqual([false, false, false, false]);
    });

    it('has nothing to show for an empty file', () => {
        // Act & Assert
        expect(looksLikeText(new Uint8Array(0))).toBe(false);
    });

    it('forgives a character cut by the end of the sample, but only when the sample is cut', () => {
        // Arrange
        const whole = utf8('τέλος');
        const cut = whole.subarray(0, whole.length - 1);

        // Act & Assert
        expect(looksLikeText(cut, true)).toBe(true);
        expect(looksLikeText(cut, false)).toBe(false);
    });
});

describe('mayBeText', () => {
    it('lets text in an older code page through, since its name already says text', () => {
        // Act & Assert
        expect(mayBeText(GREEK_1253)).toBe(true);
        expect(mayBeText(utf8('plain'))).toBe(true);
        expect(mayBeText(new Uint8Array(0))).toBe(true);
        expect(mayBeText(Uint8Array.of(0xff, 0xfe, 0x41, 0x00))).toBe(true);
    });

    it('stops binary data under a text name', () => {
        // Act & Assert
        expect(mayBeText(PNG)).toBe(false);
        expect(mayBeText(ZIP)).toBe(false);
    });
});

describe('looksLikeTextFileAsync', () => {
    it('reads only the start of the file', async () => {
        // Arrange
        const text = 'line of text\n'.repeat(2000);
        const tail = new Uint8Array(1024);
        const file = new Blob([text, tail]);

        // Act
        const isText = await looksLikeTextFileAsync(file);

        // Assert
        expect(text.length).toBeGreaterThan(TEXT_SNIFF_BYTES);
        expect(isText).toBe(true);
    });

    it('rejects a binary file and takes a small text file whole', async () => {
        // Act & Assert
        expect(await looksLikeTextFileAsync(new Blob([PNG]))).toBe(false);
        expect(await looksLikeTextFileAsync(new Blob(['τέλος']))).toBe(true);
    });
});
