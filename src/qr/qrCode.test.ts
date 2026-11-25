import { describe, expect, it } from 'vitest';
import { jsQrDecoder } from './jsQrDecoder.js';
import { createQrMatrix, renderQrSvg, splitQrSegments, toQrMatrix } from './qrCode.js';
import type { QrEncoder, QrErrorCorrection, QrMatrix, QrSegment } from './qrCode.js';
import { qrcodeGeneratorEncoder } from './qrcodeGeneratorEncoder.js';
import { rasterizeQr } from './testing/qrPictures.js';

// The pairing QR, drawn with the encoder in use and read back with the decoder in use; stand-ins show what
// createQrMatrix asks of an encoder.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const APP_URL = 'https://example.github.io/ether-web-app/';

function base32Code(length: number): string {
    return Array.from({ length }, (_, index) => BASE32_ALPHABET[(index * 7 + 3) % 32]).join('');
}

const PAIRING_URL = `${APP_URL}#${base32Code(140)}`;

function byteOnlyVersion(text: string): number {
    return qrcodeGeneratorEncoder.encode([{ mode: 'Byte', data: text }], 'M').version;
}

// Keeps what it was asked to encode and answers with a blank matrix of version 1.
function recordingEncoder(): QrEncoder & { readonly calls: [readonly QrSegment[], QrErrorCorrection][] } {
    const calls: [readonly QrSegment[], QrErrorCorrection][] = [];

    return {
        calls,
        encode: (segments, errorCorrection) => {
            calls.push([segments, errorCorrection]);

            return toQrMatrix(21, () => false);
        },
    };
}

describe('splitQrSegments', () => {
    it('puts the URL up to "#" in byte mode and the Base32 code in alphanumeric mode', () => {
        // Act
        const segments = splitQrSegments(`${APP_URL}#ABCD2345`);

        // Assert
        expect(segments).toEqual([
            { mode: 'Byte', data: `${APP_URL}#` },
            { mode: 'Alphanumeric', data: 'ABCD2345' },
        ]);
    });

    it('encodes a bare code as alphanumeric and anything else as bytes', () => {
        // Act
        const bare = splitQrSegments('ABCD2345');
        const lowerCase = splitQrSegments(`${APP_URL}#abcd2345`);
        const noHash = splitQrSegments(APP_URL);

        // Assert
        expect(bare).toEqual([{ mode: 'Alphanumeric', data: 'ABCD2345' }]);
        expect(lowerCase).toEqual([{ mode: 'Byte', data: `${APP_URL}#abcd2345` }]);
        expect(noHash).toEqual([{ mode: 'Byte', data: APP_URL }]);
    });
});

describe('createQrMatrix', () => {
    it('round-trips a pairing URL through the decoder', () => {
        // Arrange
        const matrix = createQrMatrix(PAIRING_URL, qrcodeGeneratorEncoder);

        // Act
        const text = jsQrDecoder.decode(rasterizeQr(matrix));

        // Assert
        expect(text).toBe(PAIRING_URL);
    });

    it('needs no larger a version than byte mode alone, and at most 10', () => {
        // Act
        const matrix = createQrMatrix(PAIRING_URL, qrcodeGeneratorEncoder);

        // Assert
        expect(matrix.version).toBeLessThan(byteOnlyVersion(PAIRING_URL));
        expect(matrix.version).toBeLessThanOrEqual(10);
        expect(matrix.size).toBe(matrix.version * 4 + 17);
    });

    it('keeps non-ASCII text intact as UTF-8 bytes', () => {
        // Arrange
        const text = 'Grüße aus Αθήνα #abc';

        // Act
        const decoded = jsQrDecoder.decode(rasterizeQr(createQrMatrix(text, qrcodeGeneratorEncoder)));

        // Assert
        expect(decoded).toBe(text);
    });

    it('answers false outside the matrix', () => {
        // Act
        const matrix = createQrMatrix('ABC', qrcodeGeneratorEncoder);

        // Assert
        expect(matrix.isDark(0, 0)).toBe(true);
        expect([matrix.isDark(-1, 0), matrix.isDark(0, matrix.size), matrix.isDark(matrix.size, 0)]).toEqual([false, false, false]);
    });

    it('throws a RangeError when the text cannot fit any version', () => {
        // Act
        const create = (): QrMatrix => createQrMatrix('x'.repeat(3000), qrcodeGeneratorEncoder);

        // Assert
        expect(create).toThrow(RangeError);
    });

    it('asks the encoder for the split segments at error correction M', () => {
        // Arrange
        const encoder = recordingEncoder();

        // Act
        createQrMatrix(`${APP_URL}#ABCD2345`, encoder);

        // Assert
        expect(encoder.calls).toEqual([[splitQrSegments(`${APP_URL}#ABCD2345`), 'M']]);
    });

    it('turns an encoder that finds no version into a RangeError', () => {
        // Arrange
        const encoder: QrEncoder = {
            encode: () => {
                throw new Error('code length overflow');
            },
        };

        // Act
        const create = (): QrMatrix => createQrMatrix('x', encoder);

        // Assert
        expect(create).toThrow(RangeError);
        expect(create).toThrow('Text is too long for a QR code (1 characters)');
    });
});

describe('renderQrSvg', () => {
    it('draws black modules on white inside a 4-module quiet zone, as one crisp path without styles', () => {
        // Arrange
        const matrix = createQrMatrix(PAIRING_URL, qrcodeGeneratorEncoder);
        const extent = matrix.size + 8;

        // Act
        const svg = renderQrSvg(matrix);

        // Assert
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
        expect(svg).toContain(`viewBox="0 0 ${extent} ${extent}"`);
        expect(svg).toContain('shape-rendering="crispEdges"');
        expect(svg).toContain(`<rect width="${extent}" height="${extent}" fill="#fff"/>`);
        expect(svg.match(/<path /g)).toHaveLength(1);
        expect(svg).toContain('fill="#000"');
        expect(svg).not.toContain('style');
    });

    it('covers exactly the dark modules, offset by the quiet zone', () => {
        // Arrange
        const matrix = createQrMatrix('HELLO', qrcodeGeneratorEncoder);
        const quietZone = 2;

        // Act
        const svg = renderQrSvg(matrix, { quietZone });

        // Assert
        const drawn = new Set<string>();
        for (const [, x = '0', y = '0', length = '0'] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
            for (let offset = 0; offset < Number(length); offset++) {
                drawn.add(`${Number(y) - quietZone},${Number(x) - quietZone + offset}`);
            }
        }

        const expected = new Set<string>();
        for (let row = 0; row < matrix.size; row++) {
            for (let column = 0; column < matrix.size; column++) {
                if (matrix.isDark(row, column)) {
                    expected.add(`${row},${column}`);
                }
            }
        }

        expect(svg).toContain(`viewBox="0 0 ${matrix.size + 4} ${matrix.size + 4}"`);
        expect(drawn).toEqual(expected);
    });
});
