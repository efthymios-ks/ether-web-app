import { crc32 } from '../../crc32.js';
import { createZipBlob } from '../../zip.js';

// Small Word documents (DOCX) for tests: the parts a package needs around a body of WordprocessingML, stored in a
// ZIP that Ether's own ZIP writer builds.

const WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';

export interface DocxPart {
    readonly name: string;
    readonly data: Uint8Array | string;
}

export interface DocxFixture {
    // The children of <w:body>, such as `<w:p><w:r><w:t>Hello</w:t></w:r></w:p>`.
    readonly body: string;
    // Relationships of the main document, as <Relationship> elements.
    readonly relationships?: string;
    // More parts, such as pictures under word/media/.
    readonly parts?: readonly DocxPart[];
    // More <Default> and <Override> entries for [Content_Types].xml.
    readonly contentTypes?: string;
}

export function paragraphXml(text: string): string {
    return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function contentTypesXml(extra: string): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" '
        + 'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + `${extra}</Types>`;
}

function documentXml(body: string): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + `<w:document xmlns:w="${WORD_NAMESPACE}" xmlns:r="${RELATIONSHIPS_NAMESPACE}" `
        + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
        + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        + `<w:body>${body}</w:body></w:document>`;
}

function relationshipsXml(relationships: string): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + `<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">${relationships}</Relationships>`;
}

function toBytes(data: Uint8Array | string): Uint8Array {
    return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

export async function buildZipAsync(parts: readonly DocxPart[]): Promise<Uint8Array<ArrayBuffer>> {
    const entries = parts.map(part => {
        const bytes = toBytes(part.data);

        return {
            name: part.name,
            data: new Blob([Uint8Array.from(bytes)]),
            size: bytes.length,
            crc32: crc32(bytes),
            lastModified: Date.UTC(2026, 0, 1),
        };
    });

    return new Uint8Array(await createZipBlob(entries).arrayBuffer());
}

export async function buildDocxAsync(fixture: DocxFixture): Promise<Uint8Array<ArrayBuffer>> {
    return buildZipAsync([
        { name: '[Content_Types].xml', data: contentTypesXml(fixture.contentTypes ?? '') },
        {
            name: '_rels/.rels',
            data: relationshipsXml(`<Relationship Id="rId1" Type="${OFFICE_DOCUMENT}" Target="word/document.xml"/>`),
        },
        { name: 'word/document.xml', data: documentXml(fixture.body) },
        { name: 'word/_rels/document.xml.rels', data: relationshipsXml(fixture.relationships ?? '') },
        ...(fixture.parts ?? []),
    ]);
}

export async function buildTinyDocxAsync(...paragraphs: string[]): Promise<Uint8Array<ArrayBuffer>> {
    return buildDocxAsync({ body: paragraphs.map(paragraphXml).join('') });
}
