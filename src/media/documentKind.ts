import { extensionOf, normalizeMime } from './mediaKind.js';

// How a file that is not a photo, a video or a song opens in the viewer: each kind has one renderer
// (app/documents/documentRenderers.ts). The MIME type decides when it names a kind, and the extension otherwise.
// A file with no kind can still open as text when its first bytes read as text (textSniff.ts), so this table
// only has to know the common names. Markdown and HTML are text with a preview of their own.

export type DocumentKind = 'text' | 'markdown' | 'html' | 'pdf' | 'tiff' | 'word' | 'workbook';

export const DOCUMENT_KINDS: readonly DocumentKind[] = Object.freeze([
    'text', 'markdown', 'html', 'pdf', 'tiff', 'word', 'workbook',
]);

// Word documents and Excel workbooks, templates and macro-enabled files included: their macros never run.
// application/vnd.ms-excel is left to the extension, as Windows gives that type to CSV files too.
const KIND_BY_TYPE: Readonly<Record<string, DocumentKind>> = Object.freeze({
    'application/pdf': 'pdf',
    'application/x-pdf': 'pdf',
    'image/tiff': 'tiff',
    'application/msword': 'word',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.template': 'word',
    'application/vnd.ms-word.document.macroenabled.12': 'word',
    'application/vnd.ms-word.template.macroenabled.12': 'word',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'workbook',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.template': 'workbook',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'workbook',
    'application/vnd.ms-excel.template.macroenabled.12': 'workbook',
    'application/vnd.ms-excel.sheet.binary.macroenabled.12': 'workbook',
    'text/markdown': 'markdown',
    'text/x-markdown': 'markdown',
    'text/html': 'html',
    'application/json': 'text',
    'application/x-ndjson': 'text',
    'application/xml': 'text',
    'application/yaml': 'text',
    'application/x-yaml': 'text',
    'application/toml': 'text',
    'application/csv': 'text',
    'application/javascript': 'text',
    'application/x-javascript': 'text',
    'application/ecmascript': 'text',
    'application/typescript': 'text',
    'application/x-typescript': 'text',
    'application/x-sh': 'text',
    'application/x-shellscript': 'text',
    'application/x-csh': 'text',
    'application/sql': 'text',
    'application/x-sql': 'text',
    'application/graphql': 'text',
    'application/x-httpd-php': 'text',
    'application/x-php': 'text',
    'application/x-perl': 'text',
    'application/x-ruby': 'text',
    'application/x-python': 'text',
    'application/x-tex': 'text',
    'application/x-latex': 'text',
    'application/x-subrip': 'text',
    'application/x-pem-file': 'text',
    'application/pgp-keys': 'text',
    'application/pgp-signature': 'text',
    'message/rfc822': 'text',
});

const MEDIA_TYPE = /^(image|video|audio)\//;

// Structured text under any name, e.g. application/ld+json or application/atom+xml.
const TEXT_TYPE_SUFFIXES: readonly string[] = Object.freeze(['+json', '+xml']);

const TEXT_EXTENSIONS: readonly string[] = Object.freeze([
    'txt', 'text', 'log', 'rst', 'adoc', 'org', 'nfo',
    'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'geojson', 'xml', 'yaml', 'yml', 'toml',
    'ini', 'cfg', 'conf', 'config', 'properties', 'env', 'editorconfig', 'gitignore', 'gitattributes',
    'xhtml', 'css', 'scss', 'sass', 'less',
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'cts', 'tsx', 'vue', 'svelte',
    'py', 'rb', 'php', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'cs', 'go', 'rs',
    'dart', 'lua', 'pl', 'r', 'sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1', 'psm1',
    'sql', 'graphql', 'gql', 'proto', 'gradle', 'cmake', 'csproj', 'sln', 'lock', 'diff', 'patch',
    'tex', 'bib', 'srt', 'vtt', 'sub', 'ass', 'ssa', 'sbv', 'lrc',
    'ics', 'vcf', 'eml', 'gpx', 'kml', 'reg', 'url', 'pem', 'crt', 'pub', 'asc', 'csr',
]);

// A .dot file is far more often a Graphviz graph than a Word template, so it has no kind of its own and opens as
// text when it reads as text.
const KIND_BY_EXTENSION: Readonly<Record<string, DocumentKind>> = Object.freeze({
    pdf: 'pdf',
    tif: 'tiff',
    tiff: 'tiff',
    doc: 'word',
    docx: 'word',
    docm: 'word',
    dotx: 'word',
    dotm: 'word',
    xls: 'workbook',
    xlsx: 'workbook',
    xlsm: 'workbook',
    xlsb: 'workbook',
    xltx: 'workbook',
    xltm: 'workbook',
    md: 'markdown',
    markdown: 'markdown',
    html: 'html',
    htm: 'html',
    ...Object.fromEntries(TEXT_EXTENSIONS.map(extension => [extension, 'text' as const])),
});

function kindOfType(type: string): DocumentKind | undefined {
    const known = KIND_BY_TYPE[type];
    if (known != null) {
        return known;
    }

    if (type.startsWith('text/')) {
        return 'text';
    }

    // SVG is a picture: it shows through an <img>, never as its source.
    const isStructuredText = !type.startsWith('image/') && TEXT_TYPE_SUFFIXES.some(suffix => type.endsWith(suffix));

    return isStructuredText ? 'text' : undefined;
}

// text/plain says no more than that a file is text, so a Markdown or HTML name under it says which text.
function refinedByName(kind: DocumentKind, type: string, name: string): DocumentKind {
    if (type !== 'text/plain') {
        return kind;
    }

    const named = KIND_BY_EXTENSION[extensionOf(name)];

    return named === 'markdown' || named === 'html' ? named : kind;
}

// The kind a file opens as, or undefined when no renderer is known for it. The extension also decides when the
// type names no kind of its own, as for the CSV files Windows reports as application/vnd.ms-excel, but never
// against a picture, video or audio type: an MPEG transport stream named .ts stays a video.
// XHTML stays text: only an HTML page has a preview.
export function documentKindOf(mime: string, name: string): DocumentKind | undefined {
    const type = normalizeMime(mime);
    const kind = kindOfType(type);
    if (kind != null) {
        return refinedByName(kind, type, name);
    }

    return MEDIA_TYPE.test(type) ? undefined : KIND_BY_EXTENSION[extensionOf(name)];
}
