import { describe, expect, it } from 'vitest';
import { byteOrderMarkOf, decodeTextBytes, isUtf8, preferredCodePage, withoutCutCharacter } from './textEncoding.js';

const GREEK = 'Καλημέρα κόσμε, τι κάνεις σήμερα;';
const FRENCH = 'Le café est fermé, à bientôt près de la forêt.';

function utf8(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

function utf16(text: string, isLittleEndian: boolean): Uint8Array {
    const bytes = new Uint8Array(2 + text.length * 2);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xfeff, isLittleEndian);
    for (let index = 0; index < text.length; index++) {
        view.setUint16(2 + index * 2, text.charCodeAt(index), isLittleEndian);
    }

    return bytes;
}

// The bytes of a text in a Windows code page, found by decoding every byte once.
function singleByte(text: string, codePage: number): Uint8Array {
    const decoder = new TextDecoder(`windows-${codePage}`);
    const byteOf = new Map<string, number>();
    for (let byte = 0; byte < 256; byte++) {
        byteOf.set(decoder.decode(Uint8Array.of(byte)), byte);
    }

    return Uint8Array.from([...text].map(character => byteOf.get(character) ?? 0x3f));
}

describe('decodeTextBytes', () => {
    it('reads plain UTF-8, Greek included', () => {
        // Act
        const decoded = decodeTextBytes(utf8(`{"greeting": "${GREEK}"}`));

        // Assert
        expect(decoded).toEqual({ text: `{"greeting": "${GREEK}"}`, encoding: 'utf-8' });
    });

    it('reads UTF-8 behind its byte order mark and drops the mark', () => {
        // Arrange
        const bytes = Uint8Array.of(0xef, 0xbb, 0xbf, ...utf8(GREEK));

        // Act
        const decoded = decodeTextBytes(bytes);

        // Assert
        expect(decoded).toEqual({ text: GREEK, encoding: 'utf-8' });
    });

    it('reads UTF-16 in either byte order by its mark', () => {
        // Act
        const little = decodeTextBytes(utf16(GREEK, true));
        const big = decodeTextBytes(utf16(GREEK, false));

        // Assert
        expect(little).toEqual({ text: GREEK, encoding: 'utf-16le' });
        expect(big).toEqual({ text: GREEK, encoding: 'utf-16be' });
    });

    it('reads legacy Greek text, such as subtitles saved by older Windows programs, as Windows-1253', () => {
        // Arrange
        const subtitles = `1\r\n00:00:01,000 --> 00:00:03,000\r\n${GREEK}\r\n`;

        // Act
        const decoded = decodeTextBytes(singleByte(subtitles, 1253), { preferred: 1252 });

        // Assert
        expect(decoded).toEqual({ text: subtitles, encoding: 'windows-1253' });
    });

    it('reads legacy Western text as Windows-1252, even on a browser set to Greek', () => {
        // Act
        const decoded = decodeTextBytes(singleByte(FRENCH, 1252), { preferred: 1253 });

        // Assert
        expect(decoded).toEqual({ text: FRENCH, encoding: 'windows-1252' });
    });

    it('gives a tie between the code pages to the preferred one', () => {
        // Arrange
        const copyrightLine = Uint8Array.of(0x41, 0x20, 0xa9, 0x20, 0x42);

        // Act
        const encodings = ([1253, 1252] as const)
            .map(preferred => decodeTextBytes(copyrightLine, { preferred }).encoding);

        // Assert
        expect(encodings).toEqual(['windows-1253', 'windows-1252']);
    });

    it('still reads UTF-8 when the sample ends in the middle of a character', () => {
        // Arrange
        const whole = utf8(GREEK);
        const cut = whole.subarray(0, whole.length - 1);

        // Act
        const decoded = decodeTextBytes(cut, { isCut: true });

        // Assert
        expect(decoded.encoding).toBe('utf-8');
        expect(GREEK.startsWith(decoded.text)).toBe(true);
        expect(decoded.text).not.toContain('�');
    });

    it('drops half a code unit at the end of a cut UTF-16 sample', () => {
        // Arrange
        const whole = utf16('αβγ', true);

        // Act
        const decoded = decodeTextBytes(whole.subarray(0, whole.length - 1), { isCut: true });

        // Assert
        expect(decoded).toEqual({ text: 'αβ', encoding: 'utf-16le' });
    });
});

describe('the helpers of text decoding', () => {
    it('finds a byte order mark and its length', () => {
        // Act & Assert
        expect(byteOrderMarkOf(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41))).toEqual({ encoding: 'utf-8', length: 3 });
        expect(byteOrderMarkOf(Uint8Array.of(0xff, 0xfe, 0x41, 0x00))).toEqual({ encoding: 'utf-16le', length: 2 });
        expect(byteOrderMarkOf(Uint8Array.of(0xfe, 0xff, 0x00, 0x41))).toEqual({ encoding: 'utf-16be', length: 2 });
        expect(byteOrderMarkOf(utf8('plain'))).toBeUndefined();
    });

    it('cuts only a character the end of the sample splits', () => {
        // Arrange
        const euro = utf8('a€');

        // Act
        const lengths = [euro, euro.subarray(0, 3), euro.subarray(0, 2), utf8('abc'), new Uint8Array(0)]
            .map(bytes => withoutCutCharacter(bytes).length);

        // Assert
        expect(lengths).toEqual([4, 1, 1, 3, 0]);
    });

    it('tells valid UTF-8 from other bytes', () => {
        // Act & Assert
        expect(isUtf8(utf8(GREEK))).toBe(true);
        expect(isUtf8(singleByte(GREEK, 1253))).toBe(false);
    });

    it('prefers Greek for a browser set to Greek, and Western otherwise', () => {
        // Act & Assert
        expect(preferredCodePage(['el-GR', 'en'])).toBe(1253);
        expect(preferredCodePage(['en-US', 'el'])).toBe(1253);
        expect(preferredCodePage(['en-GB', 'fr'])).toBe(1252);
        expect(preferredCodePage([])).toBe(1252);
    });
});
