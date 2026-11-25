import { h } from '../dom.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import type { DocumentRenderer, DocumentView } from './documentTypes.js';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import { DOCUMENT_ID_PREFIX, followLinksWithin, sanitizeDocumentHtml } from './docxHtml.js';
import type { HtmlSanitizer } from './htmlSanitizer.js';
import type { MarkdownConverter } from './markdownConverter.js';
import { markedMarkdownConverter } from './markedMarkdownConverter.js';
import { createTextElement, readFileTextAsync } from './textDocument.js';
import type { FileText } from './textDocument.js';

// A Markdown or HTML file, just opened: Raw | Preview over the file, on Preview. Preview shows it formatted on the
// Word view's white paper, through the sanitiser Word documents go through: a Markdown file as its converter
// renders it, a web page as its own content. So no script, style or form of the file applies, and nothing loads
// from the network. Raw is the text view of any text file. Both show the same first part of the file, and the
// choice holds for this file only.

export type MarkupFormat = 'markdown' | 'html';

export type MarkupMode = 'raw' | 'preview';

// The libraries a preview is made with; the renderers at the end name the ones in use.
export interface MarkupLibraries {
    readonly markdown: MarkdownConverter;
    readonly sanitizer: HtmlSanitizer;
}

// The switch's buttons, in order.
const MODES: readonly MarkupMode[] = Object.freeze(['raw', 'preview']);

const MODE_LABELS: Readonly<Record<MarkupMode, TranslationKey>> = Object.freeze({
    raw: 'documents.markup.raw',
    preview: 'documents.markup.preview',
});

export const NOTHING_TO_PREVIEW_TEXT: Translation = Object.freeze({ key: 'documents.markup.nothingToPreview' });

// GitHub's id for a heading, which a Markdown file's own links name: its text in lower case, without punctuation
// or symbols, its spaces as hyphens.
export function headingSlug(text: string): string {
    return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

function uniqueId(slug: string, used: ReadonlySet<string>): string {
    const base = `${DOCUMENT_ID_PREFIX}${slug}`;
    let id = base;
    for (let count = 1; used.has(id); count++) {
        id = `${base}-${count}`;
    }

    return id;
}

// Each heading without an id gets GitHub's, with -1, -2… after a repeat, and the document's prefix.
function giveHeadingsIds(fragment: DocumentFragment): void {
    const used = new Set([...fragment.querySelectorAll('[id]')].map(element => element.id));
    for (const heading of fragment.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (heading.id !== '') {
            continue;
        }

        heading.id = uniqueId(headingSlug(heading.textContent ?? ''), used);
        used.add(heading.id);
    }
}

// A task's box becomes a disabled checkbox, which tells a screen reader whether it is ticked, in place of its
// item's bullet. It is made here, after the sanitiser, which drops every form control of the file.
function showTaskBoxes(fragment: DocumentFragment): void {
    for (const marker of [...fragment.querySelectorAll('span.document-task-box')]) {
        const box = h('input', {
            class: 'document-task-box',
            attrs: { type: 'checkbox', disabled: true, checked: marker.classList.contains('document-task-done') },
        });
        marker.closest('li')?.classList.add('document-task');
        marker.replaceWith(box);
    }
}

type PreviewReader = (text: string, libraries: MarkupLibraries) => Promise<DocumentFragment>;

// How each format becomes the preview's elements.
const PREVIEW_READERS: Readonly<Record<MarkupFormat, PreviewReader>> = Object.freeze({
    markdown: async (text, libraries) => {
        const html = await libraries.markdown.convertToHtmlAsync(text);
        const fragment = sanitizeDocumentHtml(html, libraries.sanitizer);
        giveHeadingsIds(fragment);
        showTaskBoxes(fragment);

        return fragment;
    },
    html: async (text, libraries) => sanitizeDocumentHtml(text, libraries.sanitizer),
});

// A page whose content is all scripts and styles previews as nothing, so it says Raw has the file.
function createPreviewElement(content: DocumentFragment, text: string, name: string): HTMLElement {
    const page = h('article', { class: 'word-page' });
    page.append(content);
    const hasPictures = page.querySelector('img, input, .document-picture') != null;
    const isBlank = (page.textContent ?? '').trim() === '' && !hasPictures;
    if (isBlank && text.length > 0) {
        page.append(h('p', { class: 'markup-nothing', translation: NOTHING_TO_PREVIEW_TEXT }));
    }

    const element = h('div', {
        class: 'word-document markup-preview',
        translatedAttrs: { 'aria-label': { key: 'documents.markup.previewOf', params: { name } } },
        attrs: { tabindex: 0, role: 'region' },
        children: [page],
    });
    followLinksWithin(element);

    return element;
}

// The switch stays in place, and keeps the focus, while the view under it changes. Raw is laid out the first time
// it shows.
export function createMarkupView(content: DocumentFragment, file: FileText, name: string): DocumentView {
    const preview = createPreviewElement(content, file.text, name);
    let raw: HTMLElement | undefined;
    const viewOf = (mode: MarkupMode): HTMLElement => {
        if (mode === 'preview') {
            return preview;
        }

        raw ??= createTextElement(file.text, name);

        return raw;
    };

    const buttons = MODES.map(mode => h('button', {
        class: 'segment',
        translation: MODE_LABELS[mode],
        dataset: { mode },
        attrs: { 'type': 'button', 'aria-pressed': 'false' },
        on: { click: () => show(mode) },
    }));
    const modes = h('div', {
        class: 'markup-modes',
        children: [h('div', {
            class: 'segmented',
            translatedAttrs: { 'aria-label': 'documents.markup.modes' },
            attrs: { role: 'group' },
            children: buttons,
        })],
    });
    const element = h('div', { class: 'markup-document', children: [modes, preview] });

    function show(mode: MarkupMode): void {
        const view = viewOf(mode);
        if (element.lastElementChild !== view) {
            element.lastElementChild?.replaceWith(view);
        }

        element.dataset.mode = mode;
        for (const button of buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
        }
    }

    show('preview');

    return {
        element,
        ...(file.note == null ? {} : { note: file.note }),
        dispose: () => {
            element.replaceChildren();
        },
    };
}

export function createMarkupRenderer(format: MarkupFormat, libraries: MarkupLibraries): DocumentRenderer {
    return {
        renderAsync: async request => {
            const file = await readFileTextAsync(request.file);
            const content = await PREVIEW_READERS[format](file.text, libraries);

            return createMarkupView(content, file, request.name);
        },
    };
}

// The libraries in use: marked for Markdown, and DOMPurify, as for Word documents.
const LIBRARIES: MarkupLibraries = Object.freeze({
    markdown: markedMarkdownConverter,
    sanitizer: domPurifySanitizer,
});

export const markdownRenderer: DocumentRenderer = createMarkupRenderer('markdown', LIBRARIES);

export const htmlRenderer: DocumentRenderer = createMarkupRenderer('html', LIBRARIES);
