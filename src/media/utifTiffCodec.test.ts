import { describe, expect, it } from 'vitest';
import { buildTiff, solid } from './testing/tiffFixtures.js';
import { utifTiffCodec } from './utifTiffCodec.js';

// The TIFF codec on UTIF.js, reading small real TIFF files.

function bufferOf(bytes: Uint8Array): ArrayBuffer {
    return bytes.slice().buffer;
}

describe('utifTiffCodec', () => {
    it('reads the size, subfile type and orientation of every image', () => {
        // Arrange
        const tiff = buildTiff([
            { width: 6, height: 4, rgb: solid(6, 4, [10, 20, 30]), orientation: 6 },
            { width: 3, height: 2, rgb: solid(3, 2, [200, 100, 50]) },
        ]);

        // Act
        const images = utifTiffCodec.readImages(bufferOf(tiff));

        // Assert
        expect(images.map(image => [image.width, image.height, image.subfileType, image.orientation])).toEqual([
            [6, 4, 0, 6],
            [3, 2, 0, undefined],
        ]);
    });

    it('decodes an image to straight RGBA', () => {
        // Arrange
        const tiff = buildTiff([{ width: 2, height: 1, rgb: [1, 2, 3, 4, 5, 6] }]);
        const [image] = utifTiffCodec.readImages(bufferOf(tiff));

        // Act
        const rgba = image?.decodeRgba();

        // Assert
        expect([...(rgba ?? [])]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
    });

    it('finds no picture in bytes that hold no TIFF', () => {
        // Arrange
        const emptyTiff = Uint8Array.of(0x49, 0x49, 42, 0, 0, 0, 0, 0);
        const samples = [emptyTiff, new TextEncoder().encode('not a picture at all')];

        // Act
        const images = samples.flatMap(sample => utifTiffCodec.readImages(bufferOf(sample)));

        // Assert
        expect(images.filter(image => image.width != null || image.height != null)).toEqual([]);
    });
});
