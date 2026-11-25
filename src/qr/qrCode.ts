// HS-04 and UI-03: the pairing QR. The URL keeps its case, so it goes in as bytes; the Base32 code after "#"
// fits the denser alphanumeric mode (5.5 bits per character instead of 8), which keeps the version small.

export interface QrMatrix {
    readonly size: number;
    readonly version: number;
    isDark(row: number, column: number): boolean;
}

export type QrSegmentMode = 'Byte' | 'Alphanumeric';

export interface QrSegment {
    readonly mode: QrSegmentMode;
    readonly data: string;
}

export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

// What the QR code needs of a QR library, so the library can be replaced; the composition root passes
// qrcodeGeneratorEncoder.ts.
export interface QrEncoder {
    // The smallest version that holds the segments at the error correction level. Throws when they fit none.
    encode(segments: readonly QrSegment[], errorCorrection: QrErrorCorrection): QrMatrix;
}

export interface QrSvgOptions {
    // In modules; the QR specification asks for at least 4.
    readonly quietZone?: number;
}

const BASE32_CODE = /^[A-Z2-7]+$/;
const ERROR_CORRECTION: QrErrorCorrection = 'M';
const DEFAULT_QUIET_ZONE = 4;

export function splitQrSegments(text: string): QrSegment[] {
    if (BASE32_CODE.test(text)) {
        return [{ mode: 'Alphanumeric', data: text }];
    }

    const hash = text.lastIndexOf('#');
    const code = text.slice(hash + 1);
    if (hash < 0 || !BASE32_CODE.test(code)) {
        return [{ mode: 'Byte', data: text }];
    }

    return [
        { mode: 'Byte', data: text.slice(0, hash + 1) },
        { mode: 'Alphanumeric', data: code },
    ];
}

export function createQrMatrix(text: string, encoder: QrEncoder): QrMatrix {
    try {
        return encoder.encode(splitQrSegments(text), ERROR_CORRECTION);
    } catch (error) {
        throw new RangeError(`Text is too long for a QR code (${text.length} characters)`, { cause: error });
    }
}

// A matrix of `size` × `size` modules, copied from `isDark`; outside it, every module is light.
export function toQrMatrix(size: number, isDark: (row: number, column: number) => boolean): QrMatrix {
    const modules = new Uint8Array(size * size);
    for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
            modules[row * size + column] = isDark(row, column) ? 1 : 0;
        }
    }

    const isInside = (index: number): boolean => index >= 0 && index < size;

    return {
        size,
        version: (size - 17) / 4,
        isDark: (row, column) => isInside(row) && isInside(column) && modules[row * size + column] === 1,
    };
}

// Black on white in every theme, crisp edges and one path of horizontal runs.
// No style attributes: the page's Content Security Policy forbids them.
export function renderQrSvg(matrix: QrMatrix, options: QrSvgOptions = {}): string {
    const quietZone = options.quietZone ?? DEFAULT_QUIET_ZONE;
    const extent = matrix.size + quietZone * 2;
    const path = darkRuns(matrix)
        .map(run => `M${run.column + quietZone} ${run.row + quietZone}h${run.length}v1h-${run.length}z`)
        .join('');

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges">`,
        `<rect width="${extent}" height="${extent}" fill="#fff"/>`,
        `<path fill="#000" d="${path}"/>`,
        '</svg>',
    ].join('');
}

interface DarkRun {
    readonly row: number;
    readonly column: number;
    readonly length: number;
}

function darkRuns(matrix: QrMatrix): DarkRun[] {
    const runs: DarkRun[] = [];
    for (let row = 0; row < matrix.size; row++) {
        let start = -1;
        for (let column = 0; column <= matrix.size; column++) {
            const isDark = column < matrix.size && matrix.isDark(row, column);
            if (isDark && start < 0) {
                start = column;
            }

            if (!isDark && start >= 0) {
                runs.push({ row, column: start, length: column - start });
                start = -1;
            }
        }
    }

    return runs;
}
