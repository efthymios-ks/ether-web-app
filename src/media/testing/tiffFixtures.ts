// Small TIFF files for tests, built byte by byte.

export interface TiffFixturePage {
    readonly width: number;
    readonly height: number;
    // 3 bytes a pixel, rows top to bottom; left out for a page whose pixels are never read.
    readonly rgb?: readonly number[];
    readonly orientation?: number;
}

const SHORT = 3;
const LONG = 4;

// A little-endian TIFF of uncompressed 8-bit RGB pages, each a directory followed by its pixels.
export function buildTiff(pages: readonly TiffFixturePage[]): Uint8Array {
    const parts: Uint8Array[] = [Uint8Array.of(0x49, 0x49, 42, 0, 8, 0, 0, 0)];
    let offset = 8;
    pages.forEach((page, index) => {
        const pixels = Uint8Array.from(page.rgb ?? []);
        const tags: Array<readonly [tag: number, type: number, count: number, value: number]> = [
            [256, LONG, 1, page.width],
            [257, LONG, 1, page.height],
            [258, SHORT, 3, 0],
            [259, SHORT, 1, 1],
            [262, SHORT, 1, 2],
            [273, LONG, 1, 0],
            ...(page.orientation == null ? [] : [[274, SHORT, 1, page.orientation] as const]),
            [277, SHORT, 1, 3],
            [278, LONG, 1, page.height],
            [279, LONG, 1, pixels.length],
        ];
        const directoryLength = 2 + tags.length * 12 + 4;
        const bitsOffset = offset + directoryLength;
        const pixelsOffset = bitsOffset + 6;
        const end = pixelsOffset + pixels.length;
        const directory = new DataView(new ArrayBuffer(directoryLength + 6));
        directory.setUint16(0, tags.length, true);
        tags.forEach(([tag, type, count, value], entry) => {
            const at = 2 + entry * 12;
            const stored = tag === 258 ? bitsOffset : tag === 273 ? pixelsOffset : value;
            directory.setUint16(at, tag, true);
            directory.setUint16(at + 2, type, true);
            directory.setUint32(at + 4, count, true);
            if (type === SHORT && count === 1) {
                directory.setUint16(at + 8, stored, true);
            } else {
                directory.setUint32(at + 8, stored, true);
            }
        });
        directory.setUint32(2 + tags.length * 12, index === pages.length - 1 ? 0 : end, true);
        [8, 8, 8].forEach((bits, sample) => directory.setUint16(directoryLength + sample * 2, bits, true));
        parts.push(new Uint8Array(directory.buffer), pixels);
        offset = end;
    });

    const bytes = new Uint8Array(offset);
    let at = 0;
    for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
    }

    return bytes;
}

// Every pixel the same colour.
export function solid(width: number, height: number, rgb: readonly [number, number, number]): number[] {
    return Array.from({ length: width * height }, () => rgb).flat();
}
