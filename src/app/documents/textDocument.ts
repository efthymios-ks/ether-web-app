import { decodeTextBytes } from '../../media/textEncoding.js';
import { mayBeText } from '../../media/textSniff.js';
import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRenderer } from './documentTypes.js';

// Plain text, just opened: the file's first part as selectable, monospaced text with wrapped lines.
// The text goes in through textContent only, so HTML, scripts and markup of any kind show as their source.
// The Raw view of a Markdown or HTML file (markupDocument.ts) is this view, read the same way.

// As much of a file as is read and shown.
export const TEXT_PREVIEW_BYTES = 2 * 1024 * 1024;

// The text is laid out in blocks of whole lines, so the browser can skip the ones off screen.
const BLOCK_CHARACTERS = 32 * 1024;

export const NOT_TEXT_TEXT: Translation = Object.freeze({ key: 'documents.text.notText' });
export const EMPTY_TEXT: Translation = Object.freeze({ key: 'documents.text.empty' });

// "Showing the first 2.0 MB of 14.3 MB."
export function cutNote(shownBytes: number, totalBytes: number): Translation {
    return { key: 'documents.text.cut', params: { shown: { size: shownBytes }, total: { size: totalBytes } } };
}

// The text as blocks of whole lines of about `blockSize` characters. Each cut takes one line break out, which the
// gap between two blocks stands for, so the blocks joined with line breaks are the text again.
export function splitIntoBlocks(text: string, blockSize = BLOCK_CHARACTERS): string[] {
    const blocks: string[] = [];
    let start = 0;
    while (text.length - start > blockSize) {
        let cut = text.lastIndexOf('\n', start + blockSize);
        // A line longer than a block stays whole.
        if (cut <= start) {
            cut = text.indexOf('\n', start + blockSize);
        }

        if (cut < 0) {
            break;
        }

        // A block never ends in a line break, which shows no line of its own at the end of a block.
        while (cut > start + 1 && text[cut - 1] === '\n') {
            cut--;
        }

        blocks.push(text.slice(start, cut));
        start = cut + 1;
    }

    blocks.push(text.slice(start));

    return blocks;
}

export interface FileText {
    readonly text: string;
    // That only the first part shows, or that the file is empty.
    readonly note?: Translation;
}

// The file's first part as text, its line breaks made plain. Throws when its bytes don't read as text.
export async function readFileTextAsync(file: Blob): Promise<FileText> {
    const isCut = file.size > TEXT_PREVIEW_BYTES;
    const bytes = new Uint8Array(await file.slice(0, TEXT_PREVIEW_BYTES).arrayBuffer());
    if (!mayBeText(bytes)) {
        throw new DocumentError('unreadable', NOT_TEXT_TEXT);
    }

    const text = decodeTextBytes(bytes, { isCut }).text.replace(/\r\n?/g, '\n');
    const emptyNote = text.length === 0 ? EMPTY_TEXT : undefined;
    const note = isCut ? cutNote(bytes.length, file.size) : emptyNote;

    return { text, ...(note == null ? {} : { note }) };
}

export function createTextElement(text: string, name: string): HTMLElement {
    return h('div', {
        class: 'text-document',
        translatedAttrs: { 'aria-label': { key: 'documents.textOf', params: { name } } },
        attrs: { tabindex: 0, role: 'region' },
        children: splitIntoBlocks(text).map(block => h('div', { class: 'text-document-block', text: block })),
    });
}

export const textRenderer: DocumentRenderer = {
    renderAsync: async request => {
        const { text, note } = await readFileTextAsync(request.file);
        const element = createTextElement(text, request.name);

        return { element, ...(note == null ? {} : { note }), dispose: () => undefined };
    },
};
