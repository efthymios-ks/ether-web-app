import { describe, expect, it } from 'vitest';
import { DOCUMENT_KINDS, documentKindOf } from './documentKind.js';
import type { DocumentKind } from './documentKind.js';

// Each case: the MIME type a picker reported, the file name and the kind it opens as.
type Case = readonly [mime: string, name: string, kind: DocumentKind | undefined];

function kindsOf(cases: readonly Case[]): Array<readonly [string, DocumentKind | undefined]> {
    return cases.map(([mime, name]) => [`${mime} ${name}`, documentKindOf(mime, name)] as const);
}

function expected(cases: readonly Case[]): Array<readonly [string, DocumentKind | undefined]> {
    return cases.map(([mime, name, kind]) => [`${mime} ${name}`, kind] as const);
}

describe('documentKindOf', () => {
    it('lists the kinds that have a renderer', () => {
        // Act & Assert
        expect(DOCUMENT_KINDS).toEqual(['text', 'markdown', 'html', 'pdf', 'tiff', 'word', 'workbook']);
    });

    it('opens text of every kind as text: plain, tables, data, markup and source code', () => {
        // Arrange
        const cases: Case[] = [
            ['text/plain', 'notes.txt', 'text'],
            ['text/csv', 'people.csv', 'text'],
            ['text/tab-separated-values', 'people.tsv', 'text'],
            ['text/x-python', 'tool.py', 'text'],
            ['text/calendar', 'meeting.ics', 'text'],
            ['application/json', 'data.json', 'text'],
            ['application/ld+json', 'thing.jsonld', 'text'],
            ['application/xml', 'feed.xml', 'text'],
            ['application/atom+xml', 'feed.atom', 'text'],
            ['application/x-yaml', 'config.yaml', 'text'],
            ['application/javascript', 'app.js', 'text'],
            ['application/x-sh', 'run.sh', 'text'],
            ['application/x-subrip', 'film.srt', 'text'],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });

    it('reads the extension when the type names no kind, as for files without a type', () => {
        // Arrange
        const cases: Case[] = [
            ['', 'notes.TXT', 'text'],
            ['', 'server.log', 'text'],
            ['', 'config.yml', 'text'],
            ['', 'settings.ini', 'text'],
            ['', 'film.el.srt', 'text'],
            ['', 'main.rs', 'text'],
            ['', 'app.ts', 'text'],
            ['video/mp2t', 'stream.ts', undefined],
            ['image/png', 'notes.txt', undefined],
            ['', '.gitignore', 'text'],
            ['application/octet-stream', 'data.ndjson', 'text'],
            ['application/vnd.ms-excel', 'export.csv', 'text'],
            ['', 'report.pdf', 'pdf'],
            ['application/octet-stream', 'scan.tiff', 'tiff'],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });

    it('opens Markdown and HTML for their preview, by type or by name, and XHTML as text', () => {
        // Arrange
        const cases: Case[] = [
            ['text/markdown', 'README.md', 'markdown'],
            ['text/x-markdown', 'notes', 'markdown'],
            ['', 'CHANGELOG.MD', 'markdown'],
            ['application/octet-stream', 'guide.markdown', 'markdown'],
            ['text/plain', 'README.md', 'markdown'],
            ['text/html', 'page.html', 'html'],
            ['text/html; charset=utf-8', 'download', 'html'],
            ['', 'index.htm', 'html'],
            ['text/plain', 'saved.html', 'html'],
            ['text/plain', 'notes.txt', 'text'],
            ['text/markdown', 'page.html', 'markdown'],
            ['application/xhtml+xml', 'page.xhtml', 'text'],
            ['', 'page.xhtml', 'text'],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });

    it('opens a PDF by its type, whatever its name', () => {
        // Act & Assert
        expect(documentKindOf('application/pdf', 'report.pdf')).toBe('pdf');
        expect(documentKindOf('application/x-pdf', 'download')).toBe('pdf');
        expect(documentKindOf('Application/PDF; qs=0.9', 'notes.txt')).toBe('pdf');
    });

    it('sends a TIFF to its decoder', () => {
        // Act & Assert
        expect(documentKindOf('image/tiff', 'scan.tif')).toBe('tiff');
        expect(documentKindOf('image/x-tiff', 'scan')).toBe('tiff');
    });

    it('opens Word documents and Excel workbooks by their type, templates and macro-enabled files included', () => {
        // Arrange
        const cases: Case[] = [
            ['application/msword', 'letter.doc', 'word'],
            ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'letter.docx', 'word'],
            ['application/vnd.openxmlformats-officedocument.wordprocessingml.template', 'form.dotx', 'word'],
            ['application/vnd.ms-word.document.macroEnabled.12', 'report.docm', 'word'],
            ['application/vnd.ms-word.template.macroEnabled.12', 'report.dotm', 'word'],
            ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'budget.xlsx', 'workbook'],
            ['application/vnd.openxmlformats-officedocument.spreadsheetml.template', 'budget.xltx', 'workbook'],
            ['application/vnd.ms-excel.sheet.macroEnabled.12', 'budget.xlsm', 'workbook'],
            ['application/vnd.ms-excel.template.macroEnabled.12', 'budget.xltm', 'workbook'],
            ['application/vnd.ms-excel.sheet.binary.macroEnabled.12', 'budget.xlsb', 'workbook'],
            ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'download', 'word'],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });

    it('opens Word and Excel files by their extension, and leaves application/vnd.ms-excel to it', () => {
        // Arrange
        const cases: Case[] = [
            ['', 'letter.DOC', 'word'],
            ['', 'letter.docx', 'word'],
            ['application/octet-stream', 'report.docm', 'word'],
            ['', 'form.dotx', 'word'],
            ['', 'form.dotm', 'word'],
            ['application/vnd.ms-excel', 'budget.xls', 'workbook'],
            ['application/vnd.ms-excel', 'export.csv', 'text'],
            ['', 'budget.xlsx', 'workbook'],
            ['application/octet-stream', 'budget.xlsm', 'workbook'],
            ['', 'budget.xlsb', 'workbook'],
            ['', 'budget.xltx', 'workbook'],
            ['', 'budget.xltm', 'workbook'],
            ['', 'graph.dot', undefined],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });

    it('has no kind for pictures, media, other Office files, archives and files of no known type', () => {
        // Arrange
        const cases: Case[] = [
            ['image/svg+xml', 'logo.svg', undefined],
            ['image/jpeg', 'photo.jpg', undefined],
            ['video/mp4', 'clip.mp4', undefined],
            ['audio/mpeg', 'song.mp3', undefined],
            ['video/mp2t', 'main.ts', undefined],
            ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'talk.pptx', undefined],
            ['application/vnd.oasis.opendocument.text', 'letter.odt', undefined],
            ['application/vnd.ms-excel', 'budget', undefined],
            ['application/zip', 'photos.zip', undefined],
            ['application/octet-stream', 'firmware.bin', undefined],
            ['', 'README', undefined],
        ];

        // Act
        const kinds = kindsOf(cases);

        // Assert
        expect(kinds).toEqual(expected(cases));
    });
});
