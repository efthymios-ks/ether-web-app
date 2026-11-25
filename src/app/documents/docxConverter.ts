// What the Word view needs of a DOCX library, so the library can be replaced; mammothDocxConverter.ts is the one
// in use. Received files are untrusted, and what a converter gives is sanitised before it reaches the page.

export interface DocxConvertOptions {
    // Starts every id in the document, so none clashes with an id of the app's own.
    readonly idPrefix: string;
}

export interface DocxConverter {
    // The document as plain semantic HTML, without styles or fonts: headings, paragraphs, lists, tables, links,
    // and pictures stored in the file as data: URLs. Word's Title, Subtitle, Quote, Intense Quote and Caption
    // styles become h1.document-title, p.document-subtitle, blockquote, blockquote.document-quote-intense and
    // p.document-caption, headings 7 to 9 become h6, a page break hr.document-page-break. Nothing outside the
    // package is read. Throws when the bytes are no readable Word document.
    convertToHtmlAsync(bytes: Uint8Array, options: DocxConvertOptions): Promise<string>;
}
