import type { ImageMetadataParser, ImageMetadataSegments } from './imageMetadata.js';
import { parseMetadataDate } from './metadataDates.js';
import type { EmbeddedMetadata } from './metadataTypes.js';
import {
    cleanTags,
    cleanText,
    finiteNumber,
    positiveInteger,
    roundTo,
    TEXT_LIMITS,
    toCoordinates,
    withoutUndefined,
} from './metadataValues.js';

// ImageMetadataParser on exifr, the only module that imports it. exifr loads in a chunk of its own the first time
// a picture is read, and reads a File in 64 KiB chunks, stopping once it has the segments.

type Section = Readonly<Record<string, unknown>>;

interface Exifr {
    readonly parse: typeof import('exifr').parse;
    readonly sidecar: typeof import('exifr').sidecar;
    readonly thumbnail: typeof import('exifr').thumbnail;
}

const CHUNK_BYTES = 64 * 1024;

// Raw values (no translated enums, no Date objects) so dates keep their wall-clock time and offset.
const EXIFR_OPTIONS = {
    tiff: true,
    exif: true,
    gps: true,
    ifd1: false,
    interop: false,
    makerNote: false,
    userComment: false,
    xmp: true,
    iptc: true,
    icc: false,
    jfif: false,
    ihdr: true,
    translateKeys: true,
    translateValues: false,
    reviveValues: false,
    sanitize: true,
    mergeOutput: false,
    silentErrors: true,
    chunked: true,
    firstChunkSize: CHUNK_BYTES,
    chunkSize: CHUNK_BYTES,
    chunkLimit: 8,
};

interface DateSource {
    readonly section: string;
    readonly date: string;
    readonly offsets: readonly string[];
}

// The first match wins (MD-05: DateTimeOriginal first); each date may carry its own offset tag.
const DATE_SOURCES: readonly DateSource[] = Object.freeze([
    { section: 'exif', date: 'DateTimeOriginal', offsets: ['OffsetTimeOriginal', 'OffsetTime'] },
    { section: 'exif', date: 'CreateDate', offsets: ['OffsetTimeDigitized', 'OffsetTime'] },
    { section: 'photoshop', date: 'DateCreated', offsets: [] },
    { section: 'xmp', date: 'CreateDate', offsets: [] },
]);

// exifr's output, by section (ifd0, exif, gps, iptc, dc, xmp, ihdr…), as the summary the app sends.
export function mapExifrOutput(output: unknown): EmbeddedMetadata {
    const sections = asRecord(output);
    const sectionOf = (name: string): Section => asRecord(sections[name]);
    const ifd0 = sectionOf('ifd0');
    const exif = sectionOf('exif');
    const gps = sectionOf('gps');
    const iptc = sectionOf('iptc');
    const dc = sectionOf('dc');
    const xmp = sectionOf('xmp');
    const ihdr = sectionOf('ihdr');
    const takenAt = DATE_SOURCES
        .map(source => {
            const section = sectionOf(source.section);
            const offset = source.offsets.map(key => section[key]).find(value => value != null);

            return parseMetadataDate(section[source.date], offset);
        })
        .find(date => date != null);
    const coordinates = toCoordinates(gps.latitude, gps.longitude);

    return withoutUndefined({
        dates: takenAt == null ? undefined : { exif: takenAt },
        latitude: coordinates?.latitude,
        longitude: coordinates?.longitude,
        altitude: coordinates == null ? undefined : gpsAltitude(gps),
        make: cleanText(ifd0.Make, TEXT_LIMITS.short),
        model: cleanText(ifd0.Model, TEXT_LIMITS.short),
        lens: cleanText([exif.LensModel, sectionOf('aux').Lens], TEXT_LIMITS.short),
        width: positiveInteger(exif.ExifImageWidth ?? ifd0.ImageWidth ?? ihdr.ImageWidth),
        height: positiveInteger(exif.ExifImageHeight ?? ifd0.ImageHeight ?? ihdr.ImageHeight),
        orientation: orientationOf(ifd0.Orientation),
        tags: cleanTags([iptc.Keywords, dc.subject, splitKeywords(decodeUcs2(ifd0.XPKeywords))]),
        title: cleanText([dc.title, iptc.ObjectName, decodeUcs2(ifd0.XPTitle)], TEXT_LIMITS.title),
        description: cleanText([
            dc.description,
            iptc.Caption,
            ifd0.ImageDescription,
            decodeUcs2(ifd0.XPComment),
            decodeUcs2(ifd0.XPSubject),
        ], TEXT_LIMITS.description),
        rating: ratingOf(xmp.Rating ?? ifd0.Rating),
    });
}

// Loaded on first use so the library stays out of the start-up bundle.
// The ESM build exports `sidecar` by name only; the CommonJS build puts everything on the default export.
async function loadExifrAsync(): Promise<Exifr> {
    const library = await import('exifr');

    return {
        parse: library.parse ?? library.default.parse,
        sidecar: library.sidecar ?? library.default.sidecar,
        thumbnail: library.thumbnail ?? library.default.thumbnail,
    };
}

function asRecord(value: unknown): Section {
    return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Section) : {};
}

function gpsAltitude(gps: Section): number | undefined {
    const altitude = finiteNumber(gps.GPSAltitude);
    if (altitude == null) {
        return undefined;
    }

    const isBelowSeaLevel = finiteNumber(gps.GPSAltitudeRef) === 1;

    return roundTo(isBelowSeaLevel ? -altitude : altitude, 1);
}

function orientationOf(value: unknown): number | undefined {
    const orientation = positiveInteger(value);

    return orientation != null && orientation <= 8 ? orientation : undefined;
}

function ratingOf(value: unknown): number | undefined {
    const rating = positiveInteger(value);

    return rating != null && rating <= 5 ? rating : undefined;
}

// Windows XP* tags hold UTF-16LE bytes ending in a null character.
function decodeUcs2(value: unknown): string | undefined {
    if (typeof value === 'string') {
        return value;
    }

    if (!Array.isArray(value) && !(value instanceof Uint8Array)) {
        return undefined;
    }

    const bytes = Uint8Array.from(value as ArrayLike<number>);

    return new TextDecoder('utf-16le').decode(bytes).replace(/\0+$/, '');
}

function splitKeywords(value: string | undefined): string[] {
    return value == null ? [] : value.split(';');
}

function mergeSections(...outputs: readonly unknown[]): Record<string, Section> {
    const merged: Record<string, Section> = {};
    for (const output of outputs) {
        for (const [name, section] of Object.entries(asRecord(output))) {
            merged[name] = { ...merged[name], ...asRecord(section) };
        }
    }

    return merged;
}

export const exifrMetadataParser: ImageMetadataParser = Object.freeze({
    parseFileAsync: async (file: Blob) => {
        const exifr = await loadExifrAsync();
        const output: unknown = await exifr.parse(file, EXIFR_OPTIONS);

        return output == null ? undefined : mapExifrOutput(output);
    },
    // exifr has no WebP reader, so the WebP's EXIF and XMP chunks come as raw segments.
    parseSegmentsAsync: async (segments: ImageMetadataSegments) => {
        const exifr = await loadExifrAsync();
        const tiff: unknown = segments.exif == null ? undefined : await exifr.parse(segments.exif, EXIFR_OPTIONS);
        const xmp: unknown = segments.xmp == null
            ? undefined
            : await exifr.sidecar(segments.xmp, EXIFR_OPTIONS, 'xmp');

        return mapExifrOutput(mergeSections(tiff, xmp));
    },
    readThumbnailAsync: async (file: Blob) => (await loadExifrAsync()).thumbnail(file),
});
