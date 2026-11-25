import type { Direction } from '../../client/clientTypes.js';
import { documentKindOf } from '../../media/documentKind.js';
import type { DocumentKind } from '../../media/documentKind.js';
import { isPreviewCategory } from '../../media/fileCategory.js';
import type { FileCategory } from '../../media/fileCategory.js';
import { mediaTypeOf, previewTypeOf } from '../../media/mediaKind.js';
import { looksLikeTextFileAsync } from '../../media/textSniff.js';
import type { AppContext } from '../appContext.js';
import { fileRef } from '../transfers/fileRef.js';

// Which files this page can read whole, and how each one opens: the viewer and the Details sheet agree on both.
// A received file is read from its stored pages; a sent one from the File this page still holds, which is gone
// after a reload.

export interface OpenableFile {
    readonly sessionId: string;
    readonly fileId: string;
    readonly direction: Direction;
    readonly name: string;
    readonly mime: string;
    readonly hasData: boolean;
}

export function isReadableHere(context: AppContext, file: OpenableFile): boolean {
    return file.direction === 'in' ? file.hasData : context.client.getSentFile(fileRef(file)) != null;
}

// The whole file, or undefined when this page can't read it. A damaged stored copy rejects ('verify-failed').
export async function readFileAsync(context: AppContext, file: OpenableFile): Promise<File | undefined> {
    if (file.direction === 'out') {
        return context.client.getSentFile(fileRef(file));
    }

    return file.hasData ? context.client.getReceivedFileAsync(fileRef(file)) : undefined;
}

// A photo, a video or a song this browser shows or plays itself, which this page can read.
export function canShowMedia(context: AppContext, file: OpenableFile): boolean {
    return isReadableHere(context, file) && context.services.canPreview(file.mime, file.name);
}

// The file under the type its <img>, <video> or <audio> needs to hear: a picker may report none, and an SVG draws
// only as image/svg+xml.
export function typedForPreview(file: File, mime: string, name: string): Blob {
    const type = previewTypeOf(mime, name) ?? mediaTypeOf(mime, name);

    return type === '' || file.type === type ? file : file.slice(0, file.size, type);
}

// Documents and files of no known kind may turn out to be text; photos, videos, songs and archives never do.
function mayBeTextFile(category: FileCategory): boolean {
    return category === 'document' || category === 'other';
}

// The renderer a file opens with when it is no photo, video or song this browser shows: the one of its type or
// name, else the text one when a document or a file of no known kind reads as text from its first bytes.
// Undefined when nothing opens it.
export async function documentKindForAsync(
    file: File,
    category: FileCategory,
    mime: string,
    name: string,
): Promise<DocumentKind | undefined> {
    const known = documentKindOf(mime, name);
    if (known != null || !mayBeTextFile(category)) {
        return known;
    }

    return await looksLikeTextFileAsync(file) ? 'text' : undefined;
}

// Whether the viewer may have something to show for a file of this category: photos, videos and audio, and
// documents and files of no known kind, which open there when they have a renderer or turn out to be text.
export function mayOpenInViewer(category: FileCategory): boolean {
    return isPreviewCategory(category) || mayBeTextFile(category);
}
