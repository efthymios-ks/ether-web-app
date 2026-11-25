import { describe, expect, it } from 'vitest';
import { mapExifrOutput } from './exifrMetadataParser.js';

// How exifr's output becomes the metadata summary. Reading real pictures through exifr is in
// imageMetadata.test.ts.

describe('mapExifrOutput', () => {
    it('falls back from DateTimeOriginal to CreateDate and XMP dates', () => {
        // Act
        const digitized = mapExifrOutput({
            exif: { DateTimeOriginal: '0000:00:00 00:00:00', CreateDate: '2026:01:02 03:04:05', OffsetTime: '-05:00' },
        });
        const xmp = mapExifrOutput({ photoshop: { DateCreated: '2026-01-02T03:04:05+09:00' } });

        // Assert
        expect(digitized.dates).toEqual({ exif: '2026-01-02T03:04:05-05:00' });
        expect(xmp.dates).toEqual({ exif: '2026-01-02T03:04:05+09:00' });
    });

    it('drops GPS without a fix and makes altitude below sea level negative', () => {
        // Act
        const noFix = mapExifrOutput({ gps: { latitude: 0, longitude: 0, GPSAltitude: 10 } });
        const deadSea = mapExifrOutput({
            gps: { latitude: 31.5, longitude: 35.5, GPSAltitude: 430.44, GPSAltitudeRef: Uint8Array.of(1) },
        });

        // Assert
        expect(noFix).toStrictEqual({});
        expect(deadSea).toStrictEqual({ latitude: 31.5, longitude: 35.5, altitude: -430.4 });
    });

    it('ignores out-of-range orientation and rating and reads Windows rating', () => {
        // Act
        const invalid = mapExifrOutput({ ifd0: { Orientation: 9 }, xmp: { Rating: 7 } });
        const windows = mapExifrOutput({ ifd0: { Rating: 3, XPTitle: 'Already text' } });

        // Assert
        expect(invalid).toStrictEqual({});
        expect(windows).toStrictEqual({ rating: 3, title: 'Already text' });
    });

    it('caps tag counts and text lengths so the summary stays small', () => {
        // Act
        const metadata = mapExifrOutput({
            dc: { subject: Array.from({ length: 50 }, (_, index) => `tag ${index}`), description: 'x'.repeat(5000) },
        });

        // Assert
        expect(metadata.tags).toHaveLength(30);
        expect(metadata.description).toHaveLength(1000);
    });

    it('returns nothing for empty or unexpected output', () => {
        // Act
        const values = [mapExifrOutput(undefined), mapExifrOutput('text'), mapExifrOutput([1, 2])];

        // Assert
        expect(values).toEqual([{}, {}, {}]);
    });
});
