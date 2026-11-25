import qrcode from 'qrcode-generator';
import { toQrMatrix } from './qrCode.js';
import type { QrEncoder, QrErrorCorrection, QrSegment } from './qrCode.js';

// QrEncoder on qrcode-generator, the only module that imports it.

// Type number 0 lets the library pick the smallest version that fits.
const SMALLEST_FITTING_VERSION = 0;

// The library maps each character to one byte, so UTF-8 bytes are passed as one character each.
function toByteString(text: string): string {
    return String.fromCharCode(...new TextEncoder().encode(text));
}

export const qrcodeGeneratorEncoder: QrEncoder = Object.freeze({
    encode: (segments: readonly QrSegment[], errorCorrection: QrErrorCorrection) => {
        const code = qrcode(SMALLEST_FITTING_VERSION, errorCorrection);
        for (const segment of segments) {
            code.addData(segment.mode === 'Byte' ? toByteString(segment.data) : segment.data, segment.mode);
        }

        // Throws a plain string when the data exceeds version 40.
        code.make();

        return toQrMatrix(code.getModuleCount(), (row, column) => code.isDark(row, column));
    },
});
