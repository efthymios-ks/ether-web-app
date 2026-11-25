import type { DocumentKind } from '../../media/documentKind.js';
import type { DocumentRenderer } from './documentTypes.js';

// Document kind → renderer. Each renderer loads, with its library, the first time a file of its kind opens, so the
// start-up bundle carries none of them. Markdown and HTML share one, which loads the Markdown library only for a
// Markdown file, and whose Raw view is the text renderer's.
// A new format takes three steps: a kind in media/documentKind.ts with its types and extensions, a module here
// that exports a DocumentRenderer, and its line in this table.

export type DocumentRendererLoader = () => Promise<DocumentRenderer>;

export type DocumentRendererTable = Readonly<Record<DocumentKind, DocumentRendererLoader>>;

export const DOCUMENT_RENDERERS: DocumentRendererTable = Object.freeze({
    text: async () => (await import('./textDocument.js')).textRenderer,
    markdown: async () => (await import('./markupDocument.js')).markdownRenderer,
    html: async () => (await import('./markupDocument.js')).htmlRenderer,
    pdf: async () => (await import('./pdfDocument.js')).pdfRenderer,
    tiff: async () => (await import('./tiffDocument.js')).tiffRenderer,
    word: async () => (await import('./wordDocument.js')).wordRenderer,
    workbook: async () => (await import('./workbookDocument.js')).workbookRenderer,
});
