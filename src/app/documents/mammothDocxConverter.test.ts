import { describe, expect, it } from 'vitest';
import { buildDocxAsync, buildTinyDocxAsync } from '../../media/office/testing/docxFixtures.js';
import { mammothDocxConverter } from './mammothDocxConverter.js';

// The DOCX converter on mammoth, reading small real documents: Word's built-in styles become the elements the
// page styles, and every id starts with the prefix it is given.

function styledParagraph(style: string, text: string): string {
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function parse(html: string): DocumentFragment {
    const template = document.createElement('template');
    template.innerHTML = html;

    return template.content;
}

describe('mammothDocxConverter', () => {
    it('turns Word’s title, subtitle, quotes and captions into the elements the page styles', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: styledParagraph('Title', 'Report')
                + styledParagraph('Subtitle', 'Spring')
                + styledParagraph('Quote', 'Said')
                + styledParagraph('IntenseQuote', 'Shouted')
                + styledParagraph('Caption', 'Figure 1'),
        });

        // Act
        const page = parse(await mammothDocxConverter.convertToHtmlAsync(docx, { idPrefix: 'word-' }));

        // Assert
        expect(page.querySelector('h1.document-title')?.textContent).toBe('Report');
        expect(page.querySelector('p.document-subtitle')?.textContent).toBe('Spring');
        expect(page.querySelector('blockquote:not([class]) > p')?.textContent).toBe('Said');
        expect(page.querySelector('blockquote.document-quote-intense > p')?.textContent).toBe('Shouted');
        expect(page.querySelector('p.document-caption')?.textContent).toBe('Figure 1');
    });

    it('keeps underlining and page breaks', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>Marked</w:t></w:r></w:p>'
                + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
        });

        // Act
        const page = parse(await mammothDocxConverter.convertToHtmlAsync(docx, { idPrefix: 'word-' }));

        // Assert
        expect(page.querySelector('u')?.textContent).toBe('Marked');
        expect(page.querySelector('hr.document-page-break')).not.toBeNull();
    });

    it('starts the ids it makes with the prefix', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:bookmarkStart w:id="0" w:name="intro"/><w:r><w:t>Start</w:t></w:r>'
                + '<w:bookmarkEnd w:id="0"/></w:p>',
        });

        // Act
        const page = parse(await mammothDocxConverter.convertToHtmlAsync(docx, { idPrefix: 'doc-' }));

        // Assert
        expect([...page.querySelectorAll('[id]')].map(element => element.id)).toEqual(['doc-intro']);
    });

    it('rejects a ZIP that holds no Word document', async () => {
        // Arrange
        const broken = (await buildTinyDocxAsync('Text')).slice(0, 40);

        // Act & Assert
        await expect(mammothDocxConverter.convertToHtmlAsync(broken, { idPrefix: 'word-' })).rejects.toThrow();
    });
});
