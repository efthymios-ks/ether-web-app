import { buildWorkbookOf } from './compoundFixtures.js';
import { buildDocFile, sprm } from './docFixtures.js';
import { buildDocxAsync, paragraphXml } from './docxFixtures.js';
import { buildAgileEncryptedAsync, buildEncryptedWorkbook, encryptDocFile } from './encryptionFixtures.js';

// The Word documents and Excel workbooks the end-to-end check sends between two devices and opens in the viewer
// (scripts/checks/appPairingCheck.mjs bundles this module with esbuild). Every file is built here, small, from the
// same builders the unit tests use; the locked ones open with the password `secret`.

export const CHECK_PASSWORD = 'secret';

export interface CheckFile {
    readonly name: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
}

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const IMAGE_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const LINK_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

function styledParagraph(style: string, text: string): string {
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function listItem(text: string): string {
    return '<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/>'
        + `</w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function tableXml(rows: readonly (readonly string[])[]): string {
    const cell = (text: string): string => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

    return `<w:tbl>${rows.map(row => `<w:tr>${row.map(cell).join('')}</w:tr>`).join('')}</w:tbl>`;
}

// A 24-bit BMP of a gradient, a picture big enough to see that needs no compression to build.
function gradientBmp(width: number, height: number): Uint8Array {
    const rowSize = Math.ceil((width * 3) / 4) * 4;
    const bytes = new Uint8Array(54 + rowSize * height);
    const view = new DataView(bytes.buffer);
    bytes.set([0x42, 0x4d]);
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
            const at = 54 + row * rowSize + column * 3;
            bytes[at] = 200;
            bytes[at + 1] = Math.round((row / height) * 160) + 60;
            bytes[at + 2] = Math.round((column / width) * 200);
        }
    }

    return bytes;
}

const PICTURE_XML = '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1828800" cy="914400"/>'
    + '<wp:docPr id="1" name="Picture 1" descr="A gradient"/>'
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic>'
    + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';

const NUMBERING_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/>'
    + '</w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

async function buildReportDocxAsync(title: string): Promise<Uint8Array> {
    return buildDocxAsync({
        body: [
            styledParagraph('Title', title),
            styledParagraph('Heading1', 'Καλημέρα από το Ether'),
            paragraphXml('A short Word document, sent between two devices and opened in the viewer. '
                + 'Its text wraps in a page-like column that is at most a Letter page wide.'),
            '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Bold, </w:t></w:r>'
                + '<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">italic and </w:t></w:r>'
                + '<w:hyperlink r:id="rId7"><w:r><w:t>a link</w:t></w:r></w:hyperlink></w:p>',
            listItem('First point'),
            listItem('Second point'),
            tableXml([['Item', 'Count'], ['Pens', '4'], ['Notebooks', '12']]),
            PICTURE_XML,
            paragraphXml('&lt;script&gt;alert("never runs")&lt;/script&gt;'),
        ].join(''),
        relationships: `<Relationship Id="rId5" Type="${IMAGE_RELATIONSHIP}" Target="media/gradient.bmp"/>`
            + `<Relationship Id="rId7" Type="${LINK_RELATIONSHIP}" Target="https://example.com/" `
            + 'TargetMode="External"/>'
            + '<Relationship Id="rId9" '
            + 'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" '
            + 'Target="numbering.xml"/>',
        parts: [
            { name: 'word/media/gradient.bmp', data: gradientBmp(192, 96) },
            { name: 'word/numbering.xml', data: NUMBERING_XML },
        ],
        contentTypes: '<Default Extension="bmp" ContentType="image/bmp"/>'
            + '<Override PartName="/word/numbering.xml" '
            + 'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>',
    });
}

type SheetRows = readonly (readonly unknown[])[];

const SALES: SheetRows = Object.freeze([
    ['Region', 'Product', 'Units', 'Price', 'Notes'],
    ['North', 'Tea', 120, 2.5, 'A long note that wraps inside its cell rather than widen the column without end.'],
    ['South', 'Coffee', 80, 3.25, ''],
    ['East', 'Cocoa', 45, 4, 'Seasonal'],
    ['West', 'Τσάι του βουνού', 30, 5.5, 'Greek mountain tea'],
]);

// Twelve months by twenty columns, wide enough to scroll across on a phone.
const WIDE: SheetRows = Array.from({ length: 13 }, (_value, row) => (
    Array.from({ length: 20 }, (_cell, column) => (row === 0 ? `Column ${column + 1}` : row * 100 + column))
));

// A Word 97–2003 document with a title, a heading, a list and a table, read by Ether's own reader.
function buildLetterDoc(tableReserved = 0): Uint8Array {
    const text = 'Quarterly letter\rOpening\rThe binary Word format, read by Ether itself.\r'
        + 'First item\rSecond item\rName\u0007Total\u0007\u0007Pens\u00074\u0007\u0007Closing words.\r';
    const inTable = sprm(0x2416, 1);
    const rowEnd = sprm(0x2417, 1);

    return buildDocFile({
        pieces: [{ text, compressed: true }],
        styles: [
            { sti: 0, name: 'Normal' },
            { sti: 1, name: 'heading 1', base: 0 },
            { sti: 62, name: 'Title', base: 0 },
        ],
        lists: [{ id: 11, levels: [{ format: 23 }] }],
        paragraphs: new Map([
            [0, { style: 2 }],
            [1, { style: 1 }],
            [3, { sprms: [sprm(0x460b, 1, 0)] }],
            [4, { sprms: [sprm(0x460b, 1, 0)] }],
            [5, { sprms: [inTable] }],
            [6, { sprms: [inTable] }],
            [7, { sprms: [inTable, rowEnd, sprm(0x3404, 1)] }],
            [8, { sprms: [inTable] }],
            [9, { sprms: [inTable] }],
            [10, { sprms: [inTable, rowEnd] }],
        ]),
        characters: [{ start: 29, end: 35, sprms: [sprm(0x0835, 1)] }],
        tableReserved,
    });
}

export async function buildOfficeCheckFilesAsync(): Promise<CheckFile[]> {
    const lockedDocx = await buildAgileEncryptedAsync({
        password: CHECK_PASSWORD,
        plain: await buildReportDocxAsync('Locked report'),
        spinCount: 100_000,
    });
    const lockedXlsx = await buildAgileEncryptedAsync({
        password: CHECK_PASSWORD,
        plain: buildWorkbookOf({ Locked: [['Opened with its password'], [42]] }, 'xlsx'),
        spinCount: 100_000,
    });

    return [
        { name: 'ether-check.docx', mimeType: DOCX_TYPE, bytes: await buildReportDocxAsync('Ether report') },
        { name: 'ether-locked.docx', mimeType: DOCX_TYPE, bytes: lockedDocx },
        {
            name: 'ether-check.xlsx',
            mimeType: XLSX_TYPE,
            bytes: buildWorkbookOf({ Sales: SALES, Months: WIDE }, 'xlsx'),
        },
        { name: 'ether-locked.xlsx', mimeType: XLSX_TYPE, bytes: lockedXlsx },
        {
            name: 'ether-check.xls',
            mimeType: 'application/vnd.ms-excel',
            bytes: buildWorkbookOf({ Old: SALES }, 'biff8'),
        },
        {
            name: 'ether-locked.xls',
            mimeType: 'application/vnd.ms-excel',
            bytes: buildEncryptedWorkbook([['Old and locked', 7]], CHECK_PASSWORD, 'rc4'),
        },
        { name: 'ether-check.doc', mimeType: 'application/msword', bytes: buildLetterDoc() },
        {
            name: 'ether-locked.doc',
            mimeType: 'application/msword',
            bytes: encryptDocFile(buildLetterDoc(256), CHECK_PASSWORD, 'rc4'),
        },
    ];
}
