import { toDisplayString } from '../localization/translations.js';
import type { DisplayText, Translation } from '../localization/translationTypes.js';
import type { PasswordPrompt } from './passwordPrompt.js';

// What every document renderer shares. A renderer turns one file into a view the viewer's stage shows; the
// table in documentRenderers.ts maps each document kind to its renderer.

export interface DocumentRequest {
    readonly file: Blob;
    readonly name: string;
    // Aborted when the viewer moves on or closes, so a renderer stops reading and drawing.
    readonly signal: AbortSignal;
    // Asks for the password of a protected file, in the stage; null when the user cancels.
    readonly askPasswordAsync: PasswordPrompt;
}

export interface DocumentView {
    readonly element: HTMLElement;
    // A line under the document, e.g. that only the first part shows.
    readonly note?: DisplayText;
    // Releases what the view holds: workers, canvases, observers.
    dispose(): void;
}

export interface DocumentRenderer {
    // The largest file the renderer reads into memory; a larger one is "Too large to preview here."
    // Left out by a renderer that reads only the start of a file.
    readonly maxBytes?: number;
    renderAsync(request: DocumentRequest): Promise<DocumentView>;
}

export type DocumentFailure = 'too-large' | 'unreadable' | 'password-cancelled';

// Why a file didn't open, with the words to show for it: `text` shows in the stage and follows the language,
// and the message holds them in the language of the moment.
export class DocumentError extends Error {
    override readonly name = 'DocumentError';

    constructor(readonly failure: DocumentFailure, readonly text: DisplayText) {
        super(toDisplayString(text));
    }
}

export const TOO_LARGE_TEXT: Translation = Object.freeze({ key: 'documents.tooLarge' });

export function tooLarge(): DocumentError {
    return new DocumentError('too-large', TOO_LARGE_TEXT);
}
