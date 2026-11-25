import { describe, expect, it } from 'vitest';
import { buildTiff, solid } from './testing/tiffFixtures.js';
import { decodeTiff, MAX_TIFF_PIXELS, TiffError } from './tiffDecoder.js';
import type { TiffCodec, TiffImage } from './tiffDecoder.js';

// A codec that hands out the given images, whatever the bytes.
function codecOf(...images: TiffImage[]): TiffCodec {
    return { readImages: () => images };
}

function fakeImage(width: number, height: number, subfileType: number, decodeRgba: () => Uint8Array): TiffImage {
    return { width, height, subfileType, orientation: undefined, decodeRgba };
}

interface Pixels {
    readonly width: number;
    readonly pixels: Uint8ClampedArray;
}

function pixel(image: Pixels, column: number, row: number): number[] {
    const start = (row * image.width + column) * 4;

    return [...image.pixels.subarray(start, start + 4)];
}

describe('decodeTiff', () => {
    it('decodes the first page to RGBA and counts the pages', () => {
        // Arrange
        const tiff = buildTiff([
            { width: 6, height: 4, rgb: solid(6, 4, [10, 20, 30]) },
            { width: 3, height: 2, rgb: solid(3, 2, [200, 100, 50]) },
        ]);

        // Act
        const image = decodeTiff(tiff);

        // Assert
        expect([image.width, image.height, image.pageCount]).toEqual([6, 4, 2]);
        expect(image.pixels).toHaveLength(6 * 4 * 4);
        expect(pixel(image, 0, 0)).toEqual([10, 20, 30, 255]);
        expect(pixel(image, 5, 3)).toEqual([10, 20, 30, 255]);
    });

    it('turns the pixels upright for the orientation tag', () => {
        // Arrange
        const rgb = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 128, 128, 128];
        const sideways = buildTiff([{ width: 3, height: 2, rgb, orientation: 6 }]);

        // Act
        const image = decodeTiff(sideways);

        // Assert
        expect([image.width, image.height]).toEqual([2, 3]);
        expect(pixel(image, 0, 0)).toEqual([255, 255, 255, 255]);
        expect(pixel(image, 1, 0)).toEqual([255, 0, 0, 255]);
        expect(pixel(image, 0, 2)).toEqual([128, 128, 128, 255]);
        expect(pixel(image, 1, 2)).toEqual([0, 0, 255, 255]);
    });

    it('decodes bytes that sit part way into a larger buffer', () => {
        // Arrange
        const tiff = buildTiff([{ width: 2, height: 2, rgb: solid(2, 2, [1, 2, 3]) }]);
        const backing = new Uint8Array(tiff.length + 3);
        backing.set(tiff, 3);

        // Act
        const image = decodeTiff(backing.subarray(3));

        // Assert
        expect(pixel(image, 1, 1)).toEqual([1, 2, 3, 255]);
    });

    it('refuses a picture over the pixel limit before decoding it', () => {
        // Arrange
        const huge = buildTiff([{ width: 10_000, height: 5_000 }]);

        // Act
        const decode = (): unknown => decodeTiff(huge);

        // Assert
        expect(10_000 * 5_000).toBeGreaterThan(MAX_TIFF_PIXELS);
        expect(decode).toThrow(TiffError);
        expect(decode).toThrow(/too large/);
    });

    it('says so when the bytes hold no TIFF picture', () => {
        // Arrange
        const emptyTiff = Uint8Array.of(0x49, 0x49, 42, 0, 0, 0, 0, 0);
        const samples = [emptyTiff, new TextEncoder().encode('not a picture at all')];

        // Act
        const failures = samples.map(sample => {
            try {
                decodeTiff(sample);

                return 'decoded';
            } catch (error) {
                return error instanceof TiffError ? error.failure : 'another error';
            }
        });

        // Assert
        expect(failures).toEqual(['unreadable', 'unreadable']);
    });
});

describe('decodeTiff with a stand-in codec', () => {
    it('skips reduced-size images and decodes the first full-size page', () => {
        // Arrange
        const thumbnail = fakeImage(1, 1, 1, () => Uint8Array.of(9, 9, 9, 255));
        const first = fakeImage(2, 1, 0, () => Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255));
        const second = fakeImage(4, 4, 2, () => new Uint8Array(64));

        // Act
        const image = decodeTiff(new Uint8Array(8), codecOf(thumbnail, first, second));

        // Assert
        expect([image.width, image.height, image.pageCount]).toEqual([2, 1, 2]);
        expect([...image.pixels]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
    });

    it('says a page the codec can’t decode, or decodes short, is unreadable', () => {
        // Arrange
        const failing = fakeImage(2, 2, 0, () => {
            throw new Error('Unsupported compression');
        });
        const short = fakeImage(2, 2, 0, () => new Uint8Array(4));

        // Act
        const failures = [failing, short].map(page => {
            try {
                decodeTiff(new Uint8Array(8), codecOf(page));

                return 'decoded';
            } catch (error) {
                return error instanceof TiffError ? error.failure : 'another error';
            }
        });

        // Assert
        expect(failures).toEqual(['unreadable', 'unreadable']);
    });
});
