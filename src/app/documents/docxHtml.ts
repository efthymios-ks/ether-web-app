import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import type { DocxConverter } from './docxConverter.js';
import type { HtmlSanitizer, SanitizePolicy } from './htmlSanitizer.js';
import { removeInlineStyles } from './inlineStyles.js';

// A Word document (DOCX) as HTML: a DocxConverter turns it into plain semantic HTML, without styles or fonts,
// and an HtmlSanitizer keeps only text, tables, lists, links and pictures stored in the file. Received files are
// untrusted, so the result is a sanitised fragment that is never parsed as HTML again: no script or handler of
// it runs, nothing loads from the network, and a link either moves within the document or opens a web page in
// a new tab. The previews of Markdown and HTML files (markupDocument.ts) go through the same sanitiser.

// The libraries a Word document is read with; wordDocument.ts names the ones in use.
export interface WordLibraries {
    readonly docx: DocxConverter;
    readonly sanitizer: HtmlSanitizer;
}

// Every id in a document starts with this, so none clashes with an id of the app's own.
export const DOCUMENT_ID_PREFIX = 'word-';

// Pictures the browser shows from a data: URL; others, such as EMF and WMF, show as a placeholder.
const DISPLAYABLE_PICTURE =
    /^data:image\/(?:png|jpeg|gif|webp|bmp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i;

// The addresses a link may open, in a new tab.
const WEB_LINK = /^(?:https?:|mailto:)/i;

export const PICTURE_TEXT: Translation = Object.freeze({ key: 'documents.picture' });

const ALLOWED_TAGS: readonly string[] = Object.freeze([
    'p', 'br', 'hr', 'span', 'div', 'section',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'sub', 'sup', 'mark', 'kbd',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'blockquote', 'pre', 'code', 'figure', 'figcaption',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
    'a', 'img',
]);

// `align` is how Markdown tables and web pages align a column or a block.
const ALLOWED_ATTRIBUTES: readonly string[] = Object.freeze([
    'href', 'id', 'class', 'colspan', 'rowspan', 'title', 'lang', 'src', 'alt', 'width', 'height', 'align',
]);

// Elements that go with everything in them; any other element that isn't allowed gives way to its content.
const DROPPED_TAGS: readonly string[] = Object.freeze([
    'script', 'style', 'link', 'meta', 'base', 'title', 'template', 'noscript', 'iframe', 'frame', 'frameset',
    'object', 'embed', 'applet', 'audio', 'video', 'source', 'track', 'canvas', 'svg', 'math',
    'form', 'input', 'button', 'select', 'textarea', 'option',
]);

const SANITIZE_POLICY: SanitizePolicy = Object.freeze({
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    droppedTags: DROPPED_TAGS,
    forbiddenAttributes: Object.freeze(['srcset', 'style', 'onerror', 'onload', 'formaction']),
});

const ALLOWED_TAG_SET: ReadonlySet<string> = new Set(ALLOWED_TAGS);
const ALLOWED_ATTRIBUTE_SET: ReadonlySet<string> = new Set(ALLOWED_ATTRIBUTES);
const DROPPED_TAG_SET: ReadonlySet<string> = new Set(DROPPED_TAGS);

// The same allowlist again, over what the sanitiser returned: a second line of defence, should a sanitiser bug or
// an unusual DOM let an element or an attribute through. It runs before the fragment joins the page, so nothing in
// it has run or loaded yet.
function keepAllowedOnly(fragment: DocumentFragment): void {
    for (const element of [...fragment.querySelectorAll('*')]) {
        const tag = element.localName;
        if (DROPPED_TAG_SET.has(tag)) {
            element.remove();
            continue;
        }

        if (!ALLOWED_TAG_SET.has(tag)) {
            element.replaceWith(...element.childNodes);
            continue;
        }

        for (const name of element.getAttributeNames()) {
            if (!ALLOWED_ATTRIBUTE_SET.has(name.toLowerCase())) {
                element.removeAttribute(name);
            }
        }
    }
}

// Stands in for a picture the page can't show, in a DOCX and in a .doc alike; the label may name its format.
export function picturePlaceholder(label: Translation = PICTURE_TEXT): HTMLElement {
    return h('span', {
        class: 'document-picture',
        translation: label,
        translatedAttrs: { 'aria-label': label },
        attrs: { role: 'img' },
    });
}

function prefixed(id: string): string {
    return id.startsWith(DOCUMENT_ID_PREFIX) ? id : `${DOCUMENT_ID_PREFIX}${id}`;
}

// Keeps text, tables, lists, links and the pictures a data: URL holds; other pictures become a placeholder, so
// nothing loads from the network. A link within the document keeps its target, a web or mail link opens in a new
// tab without a way back to this page, and any other link is plain text. The file's own styles go before the
// sanitiser parses it, so the page's policy has none to block.
export function sanitizeDocumentHtml(html: string, sanitizer: HtmlSanitizer): DocumentFragment {
    const fragment = sanitizer.sanitize(removeInlineStyles(html), SANITIZE_POLICY);
    keepAllowedOnly(fragment);
    for (const image of [...fragment.querySelectorAll('img')]) {
        if (!DISPLAYABLE_PICTURE.test(image.getAttribute('src') ?? '')) {
            image.replaceWith(picturePlaceholder());
        }
    }

    for (const element of [...fragment.querySelectorAll('[id]')]) {
        element.id = prefixed(element.id);
    }

    for (const link of [...fragment.querySelectorAll('a[href]')]) {
        const href = link.getAttribute('href') ?? '';
        if (href.startsWith('#') && href.length > 1) {
            link.setAttribute('href', `#${prefixed(href.slice(1))}`);
        } else if (WEB_LINK.test(href)) {
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
        } else {
            link.removeAttribute('href');
        }
    }

    return fragment;
}

// The ids a link within the document may name: its fragment as written and decoded, since a Markdown link to a
// Greek heading comes percent-encoded.
function fragmentIds(href: string): readonly string[] {
    const fragment = href.slice(1);
    try {
        return [fragment, decodeURIComponent(fragment)];
    } catch {
        return [fragment];
    }
}

// A link to a place in the document scrolls there, inside the view, rather than change the app's address.
export function followLinksWithin(element: HTMLElement): void {
    element.addEventListener('click', event => {
        const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
        if (link == null) {
            return;
        }

        event.preventDefault();
        const ids = fragmentIds(link.getAttribute('href') ?? '');
        const target = [...element.querySelectorAll('[id]')].find(candidate => ids.includes(candidate.id));
        target?.scrollIntoView({ block: 'start' });
    });
}

// The document as sanitised elements. Pictures stored in the file come as data: URLs; the converter reads no file
// outside the package. Throws when the package isn't a readable Word document.
export async function convertDocxAsync(bytes: Uint8Array, libraries: WordLibraries): Promise<DocumentFragment> {
    const html = await libraries.docx.convertToHtmlAsync(bytes, { idPrefix: DOCUMENT_ID_PREFIX });

    return sanitizeDocumentHtml(html, libraries.sanitizer);
}
