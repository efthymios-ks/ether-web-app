import type { DocBlock, DocParagraph } from '../../media/office/docModel.js';
import type { Translation } from '../localization/translationTypes.js';
import { convertDocxAsync } from './docxHtml.js';
import type { WordLibraries } from './docxHtml.js';
import { DocumentError } from './documentTypes.js';
import type { OfficeUnlockOptions } from './officeUnlock.js';

// What the Word renderer shows and says, shared by the reader of plain files (wordDocument.ts) and the one of
// compound files, Word 97–2003 documents and locked DOCX files (wordCompound.ts), which loads on demand.

export const WORD_UNREADABLE_TEXT: Translation = Object.freeze({ key: 'documents.word.unreadable' });
export const WORD_EMPTY_FILE_TEXT: Translation = Object.freeze({ key: 'documents.word.empty' });
export const WORD_OLD_FORMAT_TEXT: Translation = Object.freeze({ key: 'documents.word.oldFormat' });
export const WORD_XML_TEXT: Translation = Object.freeze({ key: 'documents.word.xml' });
export const NOT_WORD_TEXT: Translation = Object.freeze({ key: 'documents.word.notWord' });
export const RTF_NOTE: Translation = Object.freeze({ key: 'documents.word.rtf' });
export const WORD6_NOTE: Translation = Object.freeze({ key: 'documents.word.word6' });

export const WORD_UNLOCK_OPTIONS: OfficeUnlockOptions = Object.freeze({
    texts: Object.freeze({
        unsupported: 'documents.word.encryptionUnsupported',
        cancelled: Object.freeze({ key: 'documents.word.passwordCancelled' }),
        damaged: WORD_UNREADABLE_TEXT,
    }),
});

// The page's content: sanitised elements of a DOCX or a web page, or the blocks of a .doc or of plain text.
export type WordContent =
    | { readonly kind: 'html'; readonly fragment: DocumentFragment; readonly note?: Translation }
    | { readonly kind: 'blocks'; readonly blocks: readonly DocBlock[]; readonly note?: Translation };

export function unreadable(text: Translation): DocumentError {
    return new DocumentError('unreadable', text);
}

// A DOCX through the DOCX converter; a package that isn't a readable Word document can't be shown.
export async function readDocxAsync(bytes: Uint8Array, libraries: WordLibraries): Promise<WordContent> {
    try {
        return { kind: 'html', fragment: await convertDocxAsync(bytes, libraries) };
    } catch {
        throw unreadable(WORD_UNREADABLE_TEXT);
    }
}

// Plain text as paragraphs, one a line.
export function textBlocks(text: string): DocParagraph[] {
    return text.split(/\r\n|\r|\n/).map(line => ({
        kind: 'paragraph',
        role: 'body',
        level: 0,
        alignment: 'start',
        inlines: line === '' ? [] : [{ kind: 'text', text: line, format: 0 }],
    }));
}
