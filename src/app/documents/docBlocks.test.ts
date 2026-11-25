import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEXT_FORMAT } from '../../media/office/docModel.js';
import type { DocBlock, DocImage, DocListMark, DocParagraph, DocPicture } from '../../media/office/docModel.js';
import { createPictureUrls, renderDocBlocks } from './docBlocks.js';

// The elements of a Word 97–2003 document, built from the reader's blocks.

const PNG: DocImage = { mimeType: 'image/png', bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47) };

function picture(options: Partial<DocPicture>): DocPicture {
    return { kind: 'picture', layout: 'inline', ...(options.image == null ? {} : { format: 'png' }), ...options };
}

function paragraph(text: string, options: Partial<DocParagraph> = {}): DocParagraph {
    return {
        kind: 'paragraph',
        role: 'body',
        level: 0,
        alignment: 'start',
        inlines: text === '' ? [] : [{ kind: 'text', text, format: 0 }],
        ...options,
    };
}

function listItem(text: string, mark: Partial<DocListMark>): DocParagraph {
    return paragraph(text, { list: { id: 1, level: 0, format: 'bullet', start: 1, ...mark } });
}

// The markup as the page shows it, without the data attributes that carry the translation keys.
function shownMarkup(holder: HTMLElement): string {
    const copy = holder.cloneNode(true) as HTMLElement;
    for (const element of copy.querySelectorAll('*')) {
        const keys = element.getAttributeNames().filter(name => name.startsWith('data-translations-'));
        for (const name of keys) {
            element.removeAttribute(name);
        }
    }

    return copy.innerHTML;
}

function html(blocks: readonly DocBlock[], urlOf?: (image: DocImage) => string): string {
    const holder = document.createElement('div');
    holder.append(renderDocBlocks(blocks, urlOf));

    return shownMarkup(holder);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('renderDocBlocks', () => {
    it('renders the title, headings, aligned and empty paragraphs and page breaks', () => {
        // Arrange
        const blocks: DocBlock[] = [
            paragraph('Report', { role: 'title' }),
            paragraph('Q3', { role: 'subtitle' }),
            paragraph('Summary', { role: 'heading', level: 2 }),
            paragraph('Centred', { alignment: 'center' }),
            paragraph(''),
            { kind: 'page-break' },
            paragraph('Deep', { role: 'heading', level: 9 }),
        ];

        // Act
        const markup = html(blocks);

        // Assert
        expect(markup).toBe([
            '<h1 class="document-title">Report</h1>',
            '<p class="document-subtitle">Q3</p>',
            '<h2>Summary</h2>',
            '<p data-align="center">Centred</p>',
            '<p><br></p>',
            '<hr class="document-page-break">',
            '<h6>Deep</h6>',
        ].join(''));
    });

    it('nests formatting, and shows breaks and picture placeholders', () => {
        // Arrange
        const blocks = [paragraph('', {
            inlines: [
                { kind: 'text', text: 'bold italic', format: TEXT_FORMAT.bold | TEXT_FORMAT.italic },
                { kind: 'line-break' },
                { kind: 'text', text: 'x', format: TEXT_FORMAT.underline | TEXT_FORMAT.superscript },
                picture({}),
            ],
        })];

        // Act
        const markup = html(blocks);

        // Assert
        expect(markup).toBe([
            '<p><strong><em>bold italic</em></strong><br><u><sup>x</sup></u>',
            '<span class="document-picture" role="img" aria-label="Picture">Picture</span></p>',
        ].join(''));
    });

    it('puts text in as text, so markup in a document shows as it is written', () => {
        // Arrange
        const blocks = [paragraph('<img src=x onerror="window.ran = true">')];

        // Act
        const holder = document.createElement('div');
        holder.append(renderDocBlocks(blocks));

        // Assert
        expect(holder.querySelector('img')).toBeNull();
        expect(holder.textContent).toBe('<img src=x onerror="window.ran = true">');
    });

    it('shows pictures at the document’s size from the URLs it is given, cropped, with their description', () => {
        // Arrange
        const urlOf = vi.fn((image: DocImage) => `blob:test/${image.mimeType}`);
        const crop = { top: 0.1, right: 0, bottom: 0, left: 0.25 };
        const blocks = [paragraph('', {
            inlines: [
                { kind: 'text', text: 'Logo ', format: 0 },
                picture({ image: PNG, width: 120.4, height: 40, description: 'Company logo', crop }),
                picture({ image: PNG }),
            ],
        })];

        // Act
        const holder = document.createElement('div');
        holder.append(renderDocBlocks(blocks, urlOf));
        const images = [...holder.querySelectorAll('img')];

        // Assert
        expect(images.map(image => ['src', 'alt', 'width', 'height'].map(name => image.getAttribute(name)))).toEqual([
            ['blob:test/image/png', 'Company logo', '120', '40'],
            ['blob:test/image/png', 'Picture', null, null],
        ]);
        expect(images[0]?.style.getPropertyValue('object-view-box')).toBe('inset(10.00% 0.00% 0.00% 25.00%)');
        expect(images[0]?.dataset.layout).toBe('inline');
    });

    it('leads the anchor paragraph with its floating pictures, and names formats the browser can’t draw', () => {
        // Arrange
        const blocks = [paragraph('', {
            inlines: [
                { kind: 'text', text: 'Text', format: 0 },
                picture({ layout: 'floating', format: 'emf' }),
                picture({ format: 'wmf' }),
                picture({ format: 'png' }),
            ],
        })];

        // Act
        const markup = html(blocks);

        // Assert
        expect(markup).toBe([
            '<p><span class="document-picture" role="img" aria-label="Picture (EMF)">Picture (EMF)</span>Text',
            '<span class="document-picture" role="img" aria-label="Picture (WMF)">Picture (WMF)</span>',
            '<span class="document-picture" role="img" aria-label="Picture">Picture</span></p>',
        ].join(''));
    });

    it('names a TIFF picture in its placeholder, as most browsers can’t draw TIFF', () => {
        // Arrange
        const tiff: DocImage = { mimeType: 'image/tiff', bytes: Uint8Array.of(0x49, 0x49, 0x2a, 0x00) };
        const blocks = [paragraph('', { inlines: [picture({ image: tiff, format: 'tiff' })] })];

        // Act
        const markup = html(blocks, () => 'blob:test/tiff');

        // Assert
        expect(markup)
            .toBe('<p><span class="document-picture" role="img" aria-label="Picture (TIFF)">Picture (TIFF)</span></p>');
    });

    it('shows a picture as a placeholder when the browser can’t decode it', () => {
        // Arrange
        const holder = document.createElement('div');
        const blocks = [paragraph('', { inlines: [picture({ image: PNG, layout: 'floating' })] })];
        holder.append(renderDocBlocks(blocks, () => 'blob:test/broken'));

        // Act
        holder.querySelector('img')?.dispatchEvent(new Event('error'));

        // Assert
        expect(shownMarkup(holder))
            .toBe('<p><span class="document-picture" role="img" aria-label="Picture">Picture</span></p>');
    });

    it('gathers list items into nested lists, numbered by their format and start', () => {
        // Arrange
        const blocks = [
            listItem('a', {}),
            listItem('b', {}),
            listItem('b1', { level: 1, format: 'lower-alpha' }),
            listItem('c', {}),
            paragraph('between'),
            listItem('one', { id: 2, format: 'decimal', start: 3 }),
            listItem('dot', { id: 3 }),
        ];

        // Act
        const markup = html(blocks);

        // Assert
        expect(markup).toBe([
            '<ul><li>a</li><li>b<ol data-format="lower-alpha"><li>b1</li></ol></li><li>c</li></ul>',
            '<p>between</p>',
            '<ol start="3" data-format="decimal"><li>one</li></ol>',
            '<ul><li>dot</li></ul>',
        ].join(''));
    });

    it('renders tables with leading header rows in a head and paragraphs in cells', () => {
        // Arrange
        const blocks: DocBlock[] = [{
            kind: 'table',
            rows: [
                { isHeader: true, cells: [{ paragraphs: [paragraph('Name')] }, { paragraphs: [paragraph('Total')] }] },
                {
                    isHeader: false,
                    cells: [{ paragraphs: [paragraph('Ada'), paragraph('Lovelace')] }, { paragraphs: [paragraph('')] }],
                },
            ],
        }];

        // Act
        const markup = html(blocks);

        // Assert
        expect(markup).toBe([
            '<table><thead><tr><th><p>Name</p></th><th><p>Total</p></th></tr></thead>',
            '<tbody><tr><td><p>Ada</p><p>Lovelace</p></td><td><p><br></p></td></tr></tbody></table>',
        ].join(''));
    });
});

describe('createPictureUrls', () => {
    it('makes one blob URL per image and revokes them all together', () => {
        // Arrange
        const create = vi.spyOn(URL, 'createObjectURL')
            .mockImplementation(() => `blob:test/${create.mock.calls.length}`);
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
        const urls = createPictureUrls();
        const other: DocImage = { mimeType: 'image/jpeg', bytes: Uint8Array.of(0xff, 0xd8, 0xff) };

        // Act
        const handedOut = [urls.urlOf(PNG), urls.urlOf(PNG), urls.urlOf(other)];
        urls.revoke();

        // Assert
        expect(handedOut).toEqual(['blob:test/1', 'blob:test/1', 'blob:test/2']);
        expect((create.mock.calls[0]?.[0] as Blob).type).toBe('image/png');
        expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:test/1', 'blob:test/2']);
    });
});
