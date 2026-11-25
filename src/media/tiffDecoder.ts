import { utifTiffCodec } from './utifTiffCodec.js';

// TIFF pictures for the engines that don't decode TIFF themselves (every one but Safari's): the first full-size
// page as upright RGBA, decoded by a TiffCodec. The whole decoded picture sits in memory, so its size is limited.

// 40 megapixels is 160 MB of RGBA, about an A4 page scanned at 600 dpi.
export const MAX_TIFF_PIXELS = 40_000_000;

export interface DecodedTiff {
    readonly width: number;
    readonly height: number;
    // Straight RGBA, 4 bytes a pixel, rows top to bottom.
    readonly pixels: Uint8ClampedArray;
    readonly pageCount: number;
}

export type TiffFailure = 'too-large' | 'unreadable';

export class TiffError extends Error {
    override readonly name = 'TiffError';

    constructor(readonly failure: TiffFailure, message: string) {
        super(message);
    }
}

// One image of a TIFF file, as its directory describes it.
export interface TiffImage {
    readonly width: number | undefined;
    readonly height: number | undefined;
    // NewSubfileType: odd for a reduced-size version, such as a thumbnail, of another image.
    readonly subfileType: number;
    // 1 to 8, as the Orientation tag stores it.
    readonly orientation: number | undefined;
    // The stored pixels as straight RGBA, 4 bytes a pixel, rows as stored. Throws when they can't be decoded.
    decodeRgba(): Uint8Array;
}

// What the decoder needs of a TIFF library, so the library can be replaced; utifTiffCodec.ts is the one in use.
export interface TiffCodec {
    // Every image directory in the file, in file order; none with a size when the bytes hold no TIFF it reads.
    readImages(buffer: ArrayBuffer): readonly TiffImage[];
}

type SourcePoint = (column: number, row: number, width: number, height: number) => readonly [number, number];

// For each TIFF orientation 1–8, where a pixel of the upright picture comes from in the stored one.
const ORIENTATION_SOURCES: readonly SourcePoint[] = [
    (column, row) => [column, row],
    (column, row, width) => [width - 1 - column, row],
    (column, row, width, height) => [width - 1 - column, height - 1 - row],
    (column, row, _width, height) => [column, height - 1 - row],
    (column, row) => [row, column],
    (column, row, _width, height) => [row, height - 1 - column],
    (column, row, width, height) => [width - 1 - row, height - 1 - column],
    (column, row, width) => [width - 1 - row, column],
];

// An image that is not a reduced-size version, such as a thumbnail, of another page.
function isFullSizePage(image: TiffImage): boolean {
    return image.width != null && image.subfileType % 2 === 0;
}

// Turns stored pixels upright; any orientation but 2–8 leaves them as they are.
function orientPixels(width: number, height: number, pixels: Uint8ClampedArray, orientation: number): DecodedTiff {
    const source = ORIENTATION_SOURCES[orientation - 1];
    if (source == null || orientation === 1) {
        return { width, height, pixels, pageCount: 1 };
    }

    const isTurned = orientation >= 5;
    const uprightWidth = isTurned ? height : width;
    const uprightHeight = isTurned ? width : height;
    // A whole-pixel view needs a 4-byte aligned start, which a slice of a larger buffer may not have.
    const aligned = pixels.byteOffset % 4 === 0 ? pixels : pixels.slice();
    const input = new Uint32Array(aligned.buffer, aligned.byteOffset, width * height);
    const output = new Uint32Array(uprightWidth * uprightHeight);
    for (let row = 0; row < uprightHeight; row++) {
        for (let column = 0; column < uprightWidth; column++) {
            const [sourceColumn, sourceRow] = source(column, row, width, height);
            output[row * uprightWidth + column] = input[sourceRow * width + sourceColumn] ?? 0;
        }
    }

    return { width: uprightWidth, height: uprightHeight, pixels: new Uint8ClampedArray(output.buffer), pageCount: 1 };
}

// Decodes the first full-size page of a TIFF and counts its pages. Throws a TiffError for a picture over the
// pixel limit (before decoding it) and for bytes that hold no picture the codec can read.
export function decodeTiff(bytes: Uint8Array, codec: TiffCodec = utifTiffCodec): DecodedTiff {
    const isWholeBuffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
    const buffer = (isWholeBuffer ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer;
    const pages = codec.readImages(buffer).filter(isFullSizePage);
    const page = pages[0];
    const width = page?.width ?? 0;
    const height = page?.height ?? 0;
    if (page == null || width <= 0 || height <= 0) {
        throw new TiffError('unreadable', 'The TIFF file holds no picture.');
    }

    if (width * height > MAX_TIFF_PIXELS) {
        throw new TiffError('too-large', `The picture is too large to decode: ${width} × ${height} pixels.`);
    }

    let rgba: Uint8Array;
    try {
        rgba = page.decodeRgba();
    } catch {
        throw new TiffError('unreadable', 'The TIFF picture could not be decoded.');
    }

    if (rgba.length < width * height * 4) {
        throw new TiffError('unreadable', 'The TIFF picture could not be decoded.');
    }

    const pixels = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, width * height * 4);
    const upright = orientPixels(width, height, pixels, page.orientation ?? 1);

    return { ...upright, pageCount: pages.length };
}
