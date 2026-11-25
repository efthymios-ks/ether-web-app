import { extractRtfText } from '../../media/office/rtfText.js';
import { decodePlainText, sniffWordContainer } from '../../media/office/wordContainer.js';
import type { WordContainer } from '../../media/office/wordContainer.js';
import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { createPictureUrls, renderDocBlocks } from './docBlocks.js';
import type { PictureUrls } from './docBlocks.js';
import type { DocumentRenderer, DocumentRequest, DocumentView } from './documentTypes.js';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import { followLinksWithin, sanitizeDocumentHtml } from './docxHtml.js';
import type { WordLibraries } from './docxHtml.js';
import { mammothDocxConverter } from './mammothDocxConverter.js';
import {
    readDocxAsync,
    RTF_NOTE,
    textBlocks,
    unreadable,
    WORD_EMPTY_FILE_TEXT,
    WORD_OLD_FORMAT_TEXT,
    WORD_UNREADABLE_TEXT,
    WORD_XML_TEXT,
} from './wordContent.js';
import type { WordContent } from './wordContent.js';

// A Word document, just opened: its text, headings, lists, tables and pictures in one page-like column on white
// paper. The file's own bytes decide how it is read, whatever its name says: a DOCX goes through the DOCX
// converter, a Word 97–2003 file through Ether's own reader (wordCompound.ts), and a .doc that holds RTF, a web
// page or plain text shows its text. A document locked with a password asks for it first. Macros never run.

// The whole file is read into memory, pictures included.
export const MAX_WORD_BYTES = 50 * 1024 * 1024;

type ContentReader = (bytes: Uint8Array, request: DocumentRequest) => Promise<WordContent>;

function fail(text: Translation): ContentReader {
    return async () => {
        throw unreadable(text);
    };
}

// How each kind of content a file with a Word name may hold is read.
function createReaders(libraries: WordLibraries): Readonly<Record<WordContainer, ContentReader>> {
    return Object.freeze({
        'ooxml': async bytes => readDocxAsync(bytes, libraries),
        'compound': async (bytes, request) => {
            const { readCompoundAsync } = await import('./wordCompound.js');

            return readCompoundAsync(bytes, request, libraries);
        },
        'rtf': async bytes => ({
            kind: 'blocks',
            blocks: textBlocks(extractRtfText(decodePlainText(bytes))),
            note: RTF_NOTE,
        }),
        'html': async bytes => ({
            kind: 'html',
            fragment: sanitizeDocumentHtml(decodePlainText(bytes), libraries.sanitizer),
        }),
        'text': async bytes => ({ kind: 'blocks', blocks: textBlocks(decodePlainText(bytes)) }),
        'empty': fail(WORD_EMPTY_FILE_TEXT),
        'early-word': fail(WORD_OLD_FORMAT_TEXT),
        'xml': fail(WORD_XML_TEXT),
        'binary': fail(WORD_UNREADABLE_TEXT),
    });
}

function createWordView(content: WordContent, name: string, pictures: PictureUrls): DocumentView {
    const page = h('article', { class: 'word-page' });
    page.append(content.kind === 'html' ? content.fragment : renderDocBlocks(content.blocks, pictures.urlOf));
    const isEmpty = (page.textContent ?? '').trim() === '' && page.querySelector('img, .document-picture') == null;
    const element = h('div', {
        class: 'word-document',
        translatedAttrs: { 'aria-label': { key: 'documents.textOf', params: { name } } },
        attrs: { tabindex: 0, role: 'region' },
        children: [page],
    });
    followLinksWithin(element);
    const note = content.note ?? (isEmpty ? WORD_EMPTY_FILE_TEXT : undefined);

    return {
        element,
        ...(note == null ? {} : { note }),
        dispose: () => {
            page.replaceChildren();
            pictures.revoke();
        },
    };
}

export function createWordRenderer(libraries: WordLibraries): DocumentRenderer {
    const readers = createReaders(libraries);

    return {
        maxBytes: MAX_WORD_BYTES,
        renderAsync: async request => {
            const bytes = new Uint8Array(await request.file.arrayBuffer());
            const content = await readers[sniffWordContainer(bytes)](bytes, request);

            return createWordView(content, request.name, createPictureUrls());
        },
    };
}

// The libraries in use: mammoth for DOCX and DOMPurify for the HTML it gives and for web pages saved as .doc.
export const wordRenderer: DocumentRenderer = createWordRenderer({
    docx: mammothDocxConverter,
    sanitizer: domPurifySanitizer,
});
