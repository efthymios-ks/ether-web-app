import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { jsQrDecoder } from './jsQrDecoder.js';
import { createQrMatrix } from './qrCode.js';
import { qrcodeGeneratorEncoder } from './qrcodeGeneratorEncoder.js';
import { rasterizeQr } from './testing/qrPictures.js';

// The QR image decoder on jsQR, reading codes drawn by the encoder in use. jsQR itself tells which segments a
// code holds.

const PAIRING_URL = 'https://example.github.io/ether-web-app/#ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

describe('jsQrDecoder', () => {
    it('reads the pairing QR, a byte segment followed by an alphanumeric one', () => {
        // Arrange
        const image = rasterizeQr(createQrMatrix(PAIRING_URL, qrcodeGeneratorEncoder));

        // Act
        const text = jsQrDecoder.decode(image);

        // Assert
        expect(text).toBe(PAIRING_URL);
        expect(jsQR(image.data, image.width, image.height)?.chunks.map(chunk => chunk.type))
            .toEqual(['byte', 'alphanumeric']);
    });

    it('finds nothing in a frame without a code', () => {
        // Arrange
        const blank = { data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 };

        // Act
        const text = jsQrDecoder.decode(blank);

        // Assert
        expect(text).toBeUndefined();
    });

    it('names itself for the logs', () => {
        // Act & Assert
        expect(jsQrDecoder.name).toBe('jsQR');
    });
});
