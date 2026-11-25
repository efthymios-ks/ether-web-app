import jsQR from 'jsqr';
import type { QrImageData, QrImageDecoder } from './qrScanner.js';

// QrImageDecoder on jsQR, the only module that imports it.

export const jsQrDecoder: QrImageDecoder = Object.freeze({
    name: 'jsQR',
    decode: (image: QrImageData) => {
        const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });

        return result?.data ? result.data : undefined;
    },
});
