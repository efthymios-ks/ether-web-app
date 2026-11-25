import { TEXT_FORMAT } from '../../media/office/docModel.js';
import type {
    DocBlock,
    DocImage,
    DocInline,
    DocListMark,
    DocParagraph,
    DocPicture,
    DocTable,
} from '../../media/office/docModel.js';
import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { picturePlaceholder, PICTURE_TEXT } from './docxHtml.js';

// The elements of a Word 97–2003 document, read by media/office/docReader.ts: the same elements a DOCX shows as,
// so one style sheet serves both. Everything goes in as elements and text nodes, never as markup, and pictures
// show from blob: URLs that end with the view.

// Inline formatting as nested elements, outermost first.
const FORMAT_TAGS: readonly (readonly [number, 'strong' | 'em' | 'u' | 's' | 'sup' | 'sub'])[] = Object.freeze([
    [TEXT_FORMAT.bold, 'strong'],
    [TEXT_FORMAT.italic, 'em'],
    [TEXT_FORMAT.underline, 'u'],
    [TEXT_FORMAT.strike, 's'],
    [TEXT_FORMAT.superscript, 'sup'],
    [TEXT_FORMAT.subscript, 'sub'],
]);

// Formats the browser can't draw, which their placeholder names.
const NAMED_FORMATS: ReadonlySet<string> = new Set(['emf', 'wmf', 'pict', 'tiff']);

// "Picture (EMF)".
export function namedPictureText(format: string): Translation {
    return { key: 'documents.namedPicture', params: { format: format.toUpperCase() } };
}

// The URL a page loads an image from; each image gets one URL however often it shows.
export type PictureUrlOf = (image: DocImage) => string;

export interface PictureUrls {
    readonly urlOf: PictureUrlOf;
    // Lets go of every URL handed out, once the page that shows them is gone.
    revoke(): void;
}

interface OpenList {
    readonly element: HTMLOListElement | HTMLUListElement;
    readonly mark: DocListMark;
}

export function createPictureUrls(): PictureUrls {
    const urls = new Map<DocImage, string>();

    return {
        urlOf: image => {
            const known = urls.get(image);
            if (known != null) {
                return known;
            }

            const url = URL.createObjectURL(new Blob([image.bytes], { type: image.mimeType }));
            urls.set(image, url);

            return url;
        },
        revoke: () => {
            for (const url of urls.values()) {
                URL.revokeObjectURL(url);
            }

            urls.clear();
        },
    };
}

// Without `urlOf`, every picture shows as a placeholder.
export function renderDocBlocks(blocks: readonly DocBlock[], urlOf?: PictureUrlOf): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const paragraphs: DocParagraph[] = [];
    const flushParagraphs = (): void => {
        fragment.append(renderParagraphs(paragraphs.splice(0), urlOf));
    };

    for (const block of blocks) {
        if (block.kind === 'paragraph') {
            paragraphs.push(block);
            continue;
        }

        flushParagraphs();
        fragment.append(block.kind === 'table' ? renderTable(block, urlOf) : h('hr', { class: 'document-page-break' }));
    }

    flushParagraphs();

    return fragment;
}

// Paragraphs, with list items gathered into nested lists by level.
function renderParagraphs(paragraphs: readonly DocParagraph[], urlOf: PictureUrlOf | undefined): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const open: OpenList[] = [];
    for (const paragraph of paragraphs) {
        const mark = paragraph.list;
        if (mark == null) {
            open.length = 0;
            fragment.append(renderParagraph(paragraph, urlOf));
            continue;
        }

        while (open.length > 0 && (open.at(-1)?.mark.level ?? 0) > mark.level) {
            open.pop();
        }

        const top = open.at(-1);
        if (top != null && top.mark.level === mark.level && !isSameList(top.mark, mark)) {
            open.pop();
        }

        if (open.at(-1)?.mark.level !== mark.level) {
            const list = createList(mark);
            const parent = open.at(-1)?.element.lastElementChild;
            (parent ?? fragment).append(list);
            open.push({ element: list, mark });
        }

        open.at(-1)?.element.append(h('li', { children: renderInlines(paragraph.inlines, urlOf) }));
    }

    return fragment;
}

function isSameList(left: DocListMark, right: DocListMark): boolean {
    return left.id === right.id && (left.format === 'bullet') === (right.format === 'bullet');
}

function createList(mark: DocListMark): HTMLOListElement | HTMLUListElement {
    if (mark.format === 'bullet') {
        return h('ul');
    }

    return h('ol', { dataset: { format: mark.format }, attrs: { start: mark.start === 1 ? null : mark.start } });
}

function renderParagraph(paragraph: DocParagraph, urlOf: PictureUrlOf | undefined): HTMLElement {
    const element = paragraphElement(paragraph);
    element.append(...(paragraph.inlines.length === 0 ? [h('br')] : renderInlines(paragraph.inlines, urlOf)));
    if (paragraph.alignment !== 'start') {
        element.dataset.align = paragraph.alignment;
    }

    return element;
}

function paragraphElement(paragraph: DocParagraph): HTMLElement {
    if (paragraph.role === 'title') {
        return h('h1', { class: 'document-title' });
    }

    if (paragraph.role === 'subtitle') {
        return h('p', { class: 'document-subtitle' });
    }

    if (paragraph.role === 'heading') {
        const level = Math.min(6, Math.max(1, paragraph.level));

        return document.createElement(`h${level}`);
    }

    return h('p');
}

// Floating pictures lead their anchor paragraph as blocks, wherever in it they are anchored.
function renderInlines(inlines: readonly DocInline[], urlOf: PictureUrlOf | undefined): Node[] {
    const isFloating = (inline: DocInline): boolean => inline.kind === 'picture' && inline.layout === 'floating';
    const ordered = [...inlines.filter(isFloating), ...inlines.filter(inline => !isFloating(inline))];

    return ordered.map(inline => {
        if (inline.kind === 'line-break') {
            return h('br');
        }

        if (inline.kind === 'picture') {
            return renderPicture(inline, urlOf);
        }

        return FORMAT_TAGS.reduceRight<Node>(
            (child, [bit, tag]) => ((inline.format & bit) === 0 ? child : h(tag, { children: [child] })),
            document.createTextNode(inline.text),
        );
    });
}

// The image at the size the document gives it, cropped as the document crops it; a placeholder when the browser
// can't draw it, or when its bytes turn out not to decode.
function renderPicture(picture: DocPicture, urlOf: PictureUrlOf | undefined): HTMLElement {
    const label = picture.format != null && NAMED_FORMATS.has(picture.format)
        ? namedPictureText(picture.format)
        : PICTURE_TEXT;
    // TIFF pictures are kept as they are stored, which most browsers can't draw.
    if (picture.image == null || urlOf == null || picture.image.mimeType === 'image/tiff') {
        return picturePlaceholder(label);
    }

    const image = h('img', {
        class: 'document-picture-image',
        dataset: { layout: picture.layout },
        // The document's own description of the picture, else the word for a picture.
        ...(picture.description == null ? { translatedAttrs: { alt: PICTURE_TEXT } } : {}),
        attrs: {
            src: urlOf(picture.image),
            alt: picture.description,
            width: picture.width == null ? null : Math.max(1, Math.round(picture.width)),
            height: picture.height == null ? null : Math.max(1, Math.round(picture.height)),
        },
    });
    const { crop } = picture;
    if (crop != null) {
        const inset = [crop.top, crop.right, crop.bottom, crop.left]
            .map(share => `${(share * 100).toFixed(2)}%`)
            .join(' ');
        image.style.setProperty('object-view-box', `inset(${inset})`);
    }

    image.addEventListener('error', () => image.replaceWith(picturePlaceholder(label)), { once: true });

    return image;
}

function renderTable(table: DocTable, urlOf: PictureUrlOf | undefined): HTMLTableElement {
    const headerCount = table.rows.findIndex(row => !row.isHeader);
    const headerRows = headerCount < 0 ? table.rows : table.rows.slice(0, headerCount);
    const bodyRows = table.rows.slice(headerRows.length);
    const row = (cells: DocTable['rows'][number]['cells'], tag: 'td' | 'th'): HTMLTableRowElement => h('tr', {
        children: cells.map(cell => h(tag, { children: [renderParagraphs(cell.paragraphs, urlOf)] })),
    });

    const head = headerRows.length === 0
        ? null
        : h('thead', { children: headerRows.map(header => row(header.cells, 'th')) });
    const body = bodyRows.length === 0 ? null : h('tbody', { children: bodyRows.map(cells => row(cells.cells, 'td')) });

    return h('table', {
        children: [head, body],
    });
}
