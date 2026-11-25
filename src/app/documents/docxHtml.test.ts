import { describe, expect, it } from 'vitest';
import { buildDocxAsync, buildTinyDocxAsync, paragraphXml } from '../../media/office/testing/docxFixtures.js';
import type { DocxConverter, DocxConvertOptions } from './docxConverter.js';
import { convertDocxAsync, DOCUMENT_ID_PREFIX, picturePlaceholder, sanitizeDocumentHtml } from './docxHtml.js';
import type { WordLibraries } from './docxHtml.js';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import type { HtmlSanitizer } from './htmlSanitizer.js';
import { mammothDocxConverter } from './mammothDocxConverter.js';

// A DOCX through the libraries in use, mammoth and DOMPurify: semantic HTML whose scripts never run and which
// loads nothing. Stand-ins show what the app does around them, whatever they give.

const WORD_LIBRARIES: WordLibraries = Object.freeze({ docx: mammothDocxConverter, sanitizer: domPurifySanitizer });

// Lets everything through, as a sanitiser with a bug might.
const PERMISSIVE_SANITIZER: HtmlSanitizer = Object.freeze({
    sanitize: (html: string) => {
        const template = document.createElement('template');
        template.innerHTML = html;

        return template.content;
    },
});

// Gives the same HTML for any file, and keeps the options it was asked with.
function scriptedConverter(html: string): DocxConverter & { readonly calls: DocxConvertOptions[] } {
    const calls: DocxConvertOptions[] = [];

    return {
        calls,
        convertToHtmlAsync: async (_bytes, options) => {
            calls.push(options);

            return html;
        },
    };
}

const TINY_PNG = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
    0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
    0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const IMAGE_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const LINK_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

function holder(fragment: DocumentFragment): HTMLElement {
    const element = document.createElement('div');
    element.append(fragment);

    return element;
}

function inlinePictureXml(relationshipId: string): string {
    return '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="952500"/>'
        + '<wp:docPr id="1" name="Picture 1" descr="A dot"/>'
        + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        + `<pic:pic><pic:blipFill><a:blip r:embed="${relationshipId}"/></pic:blipFill></pic:pic>`
        + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
}

describe('convertDocxAsync', () => {
    it('turns paragraphs, headings and tables into elements', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p>'
                + paragraphXml('First paragraph.')
                + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
        });

        // Act
        const page = holder(await convertDocxAsync(docx, WORD_LIBRARIES));

        // Assert
        expect(page.querySelector('h1')?.textContent).toBe('Report');
        expect(page.querySelector('p')?.textContent).toBe('First paragraph.');
        expect(page.querySelector('table td')?.textContent).toBe('Cell');
    });

    it('shows a picture stored in the file from a data: URL, with its alternative text', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: inlinePictureXml('rId5'),
            relationships: `<Relationship Id="rId5" Type="${IMAGE_RELATIONSHIP}" Target="media/dot.png"/>`,
            parts: [{ name: 'word/media/dot.png', data: TINY_PNG }],
            contentTypes: '<Default Extension="png" ContentType="image/png"/>',
        });

        // Act
        const image = holder(await convertDocxAsync(docx, WORD_LIBRARIES)).querySelector('img');

        // Assert
        expect(image?.getAttribute('src')).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
        expect(image?.getAttribute('alt')).toBe('A dot');
    });

    it('opens a web link in a new tab with no way back to the app', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:hyperlink r:id="rId7"><w:r><w:t>Site</w:t></w:r></w:hyperlink></w:p>',
            relationships: `<Relationship Id="rId7" Type="${LINK_RELATIONSHIP}" `
                + 'Target="https://example.com/" TargetMode="External"/>',
        });

        // Act
        const link = holder(await convertDocxAsync(docx, WORD_LIBRARIES)).querySelector('a');

        // Assert
        expect(link?.getAttribute('href')).toBe('https://example.com/');
        expect(link?.getAttribute('target')).toBe('_blank');
        expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    });

    it('rejects a ZIP that holds no Word document', async () => {
        // Arrange
        const docx = await buildTinyDocxAsync('Text');
        const broken = docx.slice(0, 40);

        // Act & Assert
        await expect(convertDocxAsync(broken, WORD_LIBRARIES)).rejects.toThrow();
    });

    it('asks the converter for prefixed ids and sanitises what it gives', async () => {
        // Arrange
        const html = '<p id="intro" onclick="alert(1)">Hi<script>window.ran = true</script></p>';
        const converter = scriptedConverter(html);

        // Act
        const page = holder(await convertDocxAsync(new Uint8Array(4), { ...WORD_LIBRARIES, docx: converter }));

        // Assert
        expect(converter.calls).toEqual([{ idPrefix: DOCUMENT_ID_PREFIX }]);
        expect(page.innerHTML).toBe('<p id="word-intro">Hi</p>');
    });
});

describe('sanitizeDocumentHtml', () => {
    it('drops scripts, handlers, styles and embedded objects, and keeps their text', () => {
        // Arrange
        const html = '<p onclick="alert(1)" style="color:red">Hello<script>window.ran = true</script></p>'
            + '<img src="data:image/png;base64,AAAA" onerror="window.ran = true">'
            + '<object data="https://example.com/x"></object><embed src="x.swf"><style>p { color: red }</style>'
            + '<svg><script>window.ran = true</script></svg><form><button formaction="x">Go</button></form>';

        // Act
        const page = holder(sanitizeDocumentHtml(html, domPurifySanitizer));

        // Assert
        expect(page.querySelector('script, object, embed, style, svg, form, button')).toBeNull();
        expect(page.querySelector('[onclick], [onerror], [style], [formaction]')).toBeNull();
        expect(page.querySelector('p')?.textContent).toBe('Hello');
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('replaces pictures that would load from outside the file with a placeholder', () => {
        // Arrange
        const html = '<img src="https://example.com/track.png"><img src="file:///C:/secret.png">'
            + '<img src="data:image/x-emf;base64,AAAA"><img src="data:image/gif;base64,R0lGODlh">';

        // Act
        const page = holder(sanitizeDocumentHtml(html, domPurifySanitizer));

        // Assert
        expect([...page.querySelectorAll('img')].map(image => image.getAttribute('src')))
            .toEqual(['data:image/gif;base64,R0lGODlh']);
        expect(page.querySelectorAll('.document-picture')).toHaveLength(3);
    });

    it('keeps links within the document and mail links, and turns other links into text', () => {
        // Arrange
        const html = '<a href="#note-1">1</a><a href="mailto:someone@example.com">Mail</a>'
            + '<a href="javascript:alert(1)">Run</a><a href="file:///C:/x">File</a><a href="ms-word:x">App</a>'
            + '<p id="note-1">Note</p>';

        // Act
        const links = [...holder(sanitizeDocumentHtml(html, domPurifySanitizer)).querySelectorAll('a')];

        // Assert
        expect(links.map(link => [link.getAttribute('href'), link.getAttribute('target')])).toEqual([
            ['#word-note-1', null],
            ['mailto:someone@example.com', '_blank'],
            [null, null],
            [null, null],
            [null, null],
        ]);
    });

    it('gives every id the document prefix, so none clashes with the app’s own', () => {
        // Arrange
        const html = '<p id="password-prompt-message">A</p><p id="word-footnote-1">B</p>';

        // Act
        const page = holder(sanitizeDocumentHtml(html, domPurifySanitizer));
        const ids = [...page.querySelectorAll('[id]')].map(element => element.id);

        // Assert
        expect(ids).toEqual(['word-password-prompt-message', 'word-footnote-1']);
    });
});

describe('sanitizeDocumentHtml before its sanitiser', () => {
    it('hands it no style of the file, which the page’s policy would report when parsed', () => {
        // Arrange
        const given: string[] = [];
        const recording: HtmlSanitizer = Object.freeze({
            sanitize: (html: string) => {
                given.push(html);

                return PERMISSIVE_SANITIZER.sanitize(html, Object.freeze({
                    allowedTags: [],
                    allowedAttributes: [],
                    droppedTags: [],
                    forbiddenAttributes: [],
                }));
            },
        });
        const html = '<style>p { color: red }</style><p style="color: red" title="Tip">Text</p>';

        // Act
        const page = holder(sanitizeDocumentHtml(html, recording));

        // Assert
        expect(given).toEqual(['<p  title="Tip">Text</p>']);
        expect(page.innerHTML).toBe('<p title="Tip">Text</p>');
    });
});

describe('sanitizeDocumentHtml with a sanitiser that lets everything through', () => {
    it('still keeps only the allowed elements and attributes', () => {
        // Arrange
        const html = '<p onclick="alert(1)" style="color:red">Hello<script>window.ran = true</script></p>'
            + '<object data="https://example.com/x"></object><custom-tag>Kept text</custom-tag>'
            + '<a href="#top" onmouseover="alert(1)">Top</a>';

        // Act
        const page = holder(sanitizeDocumentHtml(html, PERMISSIVE_SANITIZER));

        // Assert
        expect(page.innerHTML).toBe('<p>Hello</p>Kept text<a href="#word-top">Top</a>');
    });
});

describe('picturePlaceholder', () => {
    it('names the picture for screen readers', () => {
        // Act
        const placeholder = picturePlaceholder({ key: 'documents.namedPicture', params: { format: 'EMF' } });

        // Assert
        expect(placeholder.getAttribute('role')).toBe('img');
        expect(placeholder.getAttribute('aria-label')).toBe('Picture (EMF)');
        expect(placeholder.textContent).toBe('Picture (EMF)');
    });
});
