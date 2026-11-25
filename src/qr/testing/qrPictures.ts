import type { QrMatrix } from '../qrCode.js';
import type { QrImageData } from '../qrScanner.js';

// Draws the matrix as black-on-white RGBA pixels, the way a camera frame would arrive.
export function rasterizeQr(matrix: QrMatrix, moduleSize = 4, quietZone = 4): QrImageData {
    const side = (matrix.size + quietZone * 2) * moduleSize;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
            const row = Math.floor(y / moduleSize) - quietZone;
            const column = Math.floor(x / moduleSize) - quietZone;
            if (matrix.isDark(row, column)) {
                const pixel = (y * side + x) * 4;
                data[pixel] = 0;
                data[pixel + 1] = 0;
                data[pixel + 2] = 0;
            }
        }
    }

    return { data, width: side, height: side };
}
