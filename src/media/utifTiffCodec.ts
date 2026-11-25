import UTIF from 'utif2';
import type { TiffCodec, TiffImage } from './tiffDecoder.js';

// TiffCodec on UTIF.js, the only module that imports it. It loads with the TIFF decoder, the first time a TIFF
// opens.

// The part of UTIF used here: directories keyed "t" + tag number, then RGBA for one of them.
interface UtifDirectory {
    readonly [tag: string]: unknown;
}

interface Utif {
    decode(buffer: ArrayBuffer): UtifDirectory[];
    decodeImage(buffer: ArrayBuffer, directory: UtifDirectory, directories?: UtifDirectory[]): void;
    toRGBA8(directory: UtifDirectory): Uint8Array;
}

const utif = UTIF as unknown as Utif;

const TAG_NEW_SUBFILE_TYPE = 't254';
const TAG_WIDTH = 't256';
const TAG_HEIGHT = 't257';
const TAG_ORIENTATION = 't274';

function tagNumber(directory: UtifDirectory, tag: string): number | undefined {
    const value = directory[tag];
    const isList = Array.isArray(value) || ArrayBuffer.isView(value);
    const first: unknown = isList ? (value as ArrayLike<unknown>)[0] : value;

    return typeof first === 'number' && Number.isFinite(first) ? first : undefined;
}

function readDirectories(buffer: ArrayBuffer): UtifDirectory[] {
    try {
        return utif.decode(buffer);
    } catch {
        return [];
    }
}

function toImage(buffer: ArrayBuffer, directory: UtifDirectory, directories: UtifDirectory[]): TiffImage {
    return {
        width: tagNumber(directory, TAG_WIDTH),
        height: tagNumber(directory, TAG_HEIGHT),
        subfileType: tagNumber(directory, TAG_NEW_SUBFILE_TYPE) ?? 0,
        orientation: tagNumber(directory, TAG_ORIENTATION),
        decodeRgba: () => {
            utif.decodeImage(buffer, directory, directories);

            return utif.toRGBA8(directory);
        },
    };
}

export const utifTiffCodec: TiffCodec = Object.freeze({
    readImages: (buffer: ArrayBuffer) => {
        const directories = readDirectories(buffer);

        return directories.map(directory => toImage(buffer, directory, directories));
    },
});
