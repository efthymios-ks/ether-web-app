import type { Logger } from '../core/logger.js';
import { exifrMetadataParser } from './exifrMetadataParser.js';
import type { EmbeddedMetadata } from './metadataTypes.js';
import { withoutUndefined } from './metadataValues.js';

// MD-03: EXIF, XMP and IPTC of a picture, read by an ImageMetadataParser; exifrMetadataParser.ts is the one in
// use.

// EXIF stored as TIFF bytes, and an XMP packet, as a WebP holds them in chunks of their own.
export interface ImageMetadataSegments {
    readonly exif?: Uint8Array;
    readonly xmp?: Uint8Array;
}

// What the metadata readers need of an EXIF library, so the library can be replaced.
export interface ImageMetadataParser {
    // The metadata of a picture the library finds it in by itself, such as a JPEG, TIFF, HEIC or PNG, reading
    // only the leading part of a large file; undefined when it holds none.
    parseFileAsync(file: Blob): Promise<EmbeddedMetadata | undefined>;
    parseSegmentsAsync(segments: ImageMetadataSegments): Promise<EmbeddedMetadata>;
    // TH-01: the preview JPEG most cameras embed in EXIF (IFD1); undefined when there is none.
    readThumbnailAsync(file: Blob): Promise<Uint8Array | undefined>;
}

const RIFF_HEADER_BYTES = 12;
const RIFF_CHUNK_HEADER_BYTES = 8;
const MAX_RIFF_CHUNKS = 64;
const MAX_WEBP_METADATA_BYTES = 1024 * 1024;
const VP8X_PAYLOAD_BYTES = 10;
const EXIF_PREFIX = 'Exif\0\0';

interface WebpChunks {
    readonly exif?: Uint8Array;
    readonly xmp?: Uint8Array;
    readonly width?: number;
    readonly height?: number;
}

export async function readImageMetadataAsync(
    file: Blob,
    logger: Logger,
    parser: ImageMetadataParser = exifrMetadataParser,
): Promise<EmbeddedMetadata | undefined> {
    try {
        if (await isWebpAsync(file)) {
            return await readWebpMetadataAsync(file, parser);
        }

        return await parser.parseFileAsync(file);
    } catch (error) {
        logger.debug('xfer', 'image metadata unreadable', { error });

        return undefined;
    }
}

// TH-01: the preview JPEG most cameras embed in EXIF (IFD1); undefined when there is none.
export async function readEmbeddedThumbnailAsync(
    file: Blob,
    parser: ImageMetadataParser = exifrMetadataParser,
): Promise<Blob | undefined> {
    try {
        const bytes = await parser.readThumbnailAsync(file);
        if (bytes == null || bytes.length === 0) {
            return undefined;
        }

        return new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
    } catch {
        return undefined;
    }
}

async function isWebpAsync(file: Blob): Promise<boolean> {
    const header = await readLatin1Async(file, 0, RIFF_HEADER_BYTES);

    return header.startsWith('RIFF') && header.slice(8) === 'WEBP';
}

// A WebP's EXIF and XMP chunks are found here and handed to the parser as segments; its size comes from VP8X
// when the metadata has none.
async function readWebpMetadataAsync(
    file: Blob,
    parser: ImageMetadataParser,
): Promise<EmbeddedMetadata | undefined> {
    const chunks = await readWebpChunksAsync(file);
    const metadata = await parser.parseSegmentsAsync({ exif: chunks.exif, xmp: chunks.xmp });

    return withoutUndefined({
        ...metadata,
        width: metadata.width ?? chunks.width,
        height: metadata.height ?? chunks.height,
    });
}

async function readWebpChunksAsync(file: Blob): Promise<WebpChunks> {
    let chunks: WebpChunks = {};
    let offset = RIFF_HEADER_BYTES;
    for (let index = 0; index < MAX_RIFF_CHUNKS && offset + RIFF_CHUNK_HEADER_BYTES <= file.size; index++) {
        const header = new Uint8Array(await file.slice(offset, offset + RIFF_CHUNK_HEADER_BYTES).arrayBuffer());
        const type = String.fromCharCode(...header.subarray(0, 4));
        const size = new DataView(header.buffer).getUint32(4, true);
        const payloadStart = offset + RIFF_CHUNK_HEADER_BYTES;
        chunks = { ...chunks, ...(await readWebpChunkAsync(file, type, payloadStart, size)) };
        offset = payloadStart + size + (size % 2);
    }

    return chunks;
}

async function readWebpChunkAsync(file: Blob, type: string, start: number, size: number): Promise<WebpChunks> {
    if (type === 'VP8X' && size >= VP8X_PAYLOAD_BYTES) {
        const payload = new Uint8Array(await file.slice(start, start + VP8X_PAYLOAD_BYTES).arrayBuffer());
        const view = new DataView(payload.buffer);

        return {
            width: (view.getUint32(3, true) >>> 8) + 1,
            height: (view.getUint32(6, true) >>> 8) + 1,
        };
    }

    if ((type !== 'EXIF' && type !== 'XMP ') || size > MAX_WEBP_METADATA_BYTES) {
        return {};
    }

    const payload = new Uint8Array(await file.slice(start, start + size).arrayBuffer());
    if (type === 'XMP ') {
        return { xmp: payload };
    }

    const hasPrefix = String.fromCharCode(...payload.subarray(0, EXIF_PREFIX.length)) === EXIF_PREFIX;

    return { exif: hasPrefix ? payload.subarray(EXIF_PREFIX.length) : payload };
}

async function readLatin1Async(file: Blob, start: number, end: number): Promise<string> {
    const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());

    return String.fromCharCode(...bytes);
}
