import { sheetJsCompoundFiles } from './sheetJs.js';

// OLE compound files, the container of .doc and .xls files and of password-protected Office files of every kind,
// read and rewritten through a CompoundFileCodec; SheetJS's (sheetJs.ts) is the one in use.

export interface CompoundFile {
    // The path of every entry from the root storage, storages included, such as `Root Entry/WordDocument`.
    readonly paths: readonly string[];
    // A stream at the top of the file, such as `WordDocument`; streams of embedded objects never match.
    readStream(name: string): Uint8Array | undefined;
    // Whether a stream or storage of that name is at the top of the file.
    hasEntry(name: string): boolean;
}

// What the Office readers need of a compound-file library, so the library can be replaced.
export interface CompoundFileCodec {
    // Throws when the bytes are not a readable compound file.
    read(bytes: Uint8Array): CompoundFile;
    // A new compound file like the one in `bytes`, its top-level streams replaced by new content, or removed for
    // undefined.
    rewrite(bytes: Uint8Array, changes: ReadonlyMap<string, Uint8Array | undefined>): Uint8Array;
}

const codec: CompoundFileCodec = sheetJsCompoundFiles;

// Throws when the bytes are not a readable compound file.
export function readCompoundFile(bytes: Uint8Array): CompoundFile {
    return codec.read(bytes);
}

export function tryReadCompoundFile(bytes: Uint8Array): CompoundFile | undefined {
    try {
        return readCompoundFile(bytes);
    } catch {
        return undefined;
    }
}

// A stream at the top of the compound file, such as `WordDocument`; streams of embedded objects never match.
export function readCompoundStream(container: CompoundFile, name: string): Uint8Array | undefined {
    return container.readStream(name);
}

export function hasCompoundStream(container: CompoundFile, name: string): boolean {
    return container.hasEntry(name);
}

// A new compound file like the one in `bytes`, its top-level streams replaced by new content, or removed for
// undefined.
export function rewriteCompoundFile(
    bytes: Uint8Array,
    changes: ReadonlyMap<string, Uint8Array | undefined>,
): Uint8Array {
    return codec.rewrite(bytes, changes);
}
