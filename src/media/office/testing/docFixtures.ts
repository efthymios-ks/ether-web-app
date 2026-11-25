import { buildCompoundFile, u16, u32 } from './compoundFixtures.js';

// Builds small Word 97–2003 files for tests: a hand-made FIB, piece table, formatting pages, stylesheet and list
// tables, in a compound file written by SheetJS (compoundFixtures.ts). Offsets follow [MS-DOC].

interface FixturePiece {
    readonly text: string;
    // 8-bit Windows-1252 text; otherwise UTF-16.
    readonly compressed?: boolean;
}

interface FixtureParagraph {
    readonly style?: number;
    readonly sprms?: readonly (readonly number[])[];
}

interface FixtureCharacters {
    // Character positions in the whole text, end excluded.
    readonly start: number;
    readonly end: number;
    readonly sprms: readonly (readonly number[])[];
}

interface FixtureStyle {
    readonly sti: number;
    readonly name: string;
    // 1 paragraph, 2 character.
    readonly kind?: number;
    readonly base?: number;
    readonly paragraphSprms?: readonly (readonly number[])[];
    readonly characterSprms?: readonly (readonly number[])[];
}

interface FixtureListLevel {
    readonly format: number;
    readonly start?: number;
}

interface FixtureList {
    readonly id: number;
    // Number format (nfc) and start of each level; one level makes a simple list.
    readonly levels: readonly FixtureListLevel[];
}

// Floating pictures: bytes appended to the WordDocument stream, where blip store entries may point (the delay
// stream), then the anchors (PlcfSpa) and drawing data (OfficeArtContent) for the table stream, built knowing
// where those bytes went.
interface FixtureDrawing {
    readonly delay?: readonly number[];
    readonly build: (delayAt: number) => FixtureDrawingData;
}

interface FixtureDrawingData {
    readonly anchors: readonly number[];
    readonly content: readonly number[];
}

export interface DocFixture {
    readonly pieces: readonly FixturePiece[];
    // Paragraph formatting by paragraph number, counting paragraph and cell marks from 0.
    readonly paragraphs?: ReadonlyMap<number, FixtureParagraph>;
    readonly characters?: readonly FixtureCharacters[];
    readonly styles?: readonly (FixtureStyle | undefined)[];
    readonly lists?: readonly FixtureList[];
    readonly ident?: number;
    readonly fib?: number;
    readonly flags?: number;
    readonly mainTextLength?: number;
    readonly omitTableStream?: boolean;
    // The Data stream, which holds inline pictures.
    readonly data?: readonly number[];
    readonly drawing?: FixtureDrawing;
    // Bytes left free at the start of the table stream, where an encrypted file keeps its encryption header.
    readonly tableReserved?: number;
}

const FIB_PAIRS = 93;
const PAIRS_AT = 0x9a;
const TEXT_AT = 0x400;
const FKP_SIZE = 512;
const PARAGRAPH_ENTRY_SIZE = 13;

// A sprm as bytes: its code, then the operand; a variable operand gets its length byte.
export function sprm(code: number, ...operand: number[]): number[] {
    const isVariable = code >>> 13 === 6;

    return [code & 0xff, code >>> 8, ...(isVariable ? [operand.length] : []), ...operand];
}

// A Word 6 sprm as bytes: its one-byte code, then its operand.
export function word6Sprm(code: number, ...operand: number[]): number[] {
    return [code, ...operand];
}

class ByteWriter {
    readonly bytes: number[] = [];

    get length(): number {
        return this.bytes.length;
    }

    push(values: readonly number[]): number {
        const at = this.bytes.length;
        this.bytes.push(...values);

        return at;
    }

    padTo(length: number): void {
        while (this.bytes.length < length) {
            this.bytes.push(0);
        }
    }

    setU16(at: number, value: number): void {
        this.bytes.splice(at, 2, ...u16(value));
    }

    setU32(at: number, value: number): void {
        this.bytes.splice(at, 4, ...u32(value));
    }
}

interface PlacedPiece {
    readonly cpStart: number;
    readonly cpEnd: number;
    readonly offset: number;
    readonly compressed: boolean;
}

interface FixtureRun {
    readonly start: number;
    readonly end: number;
    readonly data: number[] | undefined;
}

// The byte range in the WordDocument stream of characters [start, end), split where pieces split.
function byteRanges(pieces: readonly PlacedPiece[], start: number, end: number): Array<readonly [number, number]> {
    const ranges: Array<readonly [number, number]> = [];
    for (const piece of pieces) {
        const from = Math.max(start, piece.cpStart);
        const to = Math.min(end, piece.cpEnd);
        if (from < to) {
            const width = piece.compressed ? 1 : 2;
            const at = (cp: number): number => piece.offset + (cp - piece.cpStart) * width;
            ranges.push([at(from), at(to)]);
        }
    }

    return ranges;
}

function pieceTable(pieces: readonly PlacedPiece[], locationOf: (piece: PlacedPiece) => number): number[] {
    return [
        0x02,
        ...u32(4 * (pieces.length + 1) + 8 * pieces.length),
        ...pieces.flatMap(piece => u32(piece.cpStart)),
        ...u32(pieces.at(-1)?.cpEnd ?? 0),
        ...pieces.flatMap(piece => [0, 0, ...u32(locationOf(piece)), 0, 0]),
    ];
}

export function buildDocFile(fixture: DocFixture): Uint8Array<ArrayBuffer> {
    const word = new ByteWriter();
    const table = new ByteWriter();
    table.padTo(fixture.tableReserved ?? 0);
    word.padTo(TEXT_AT);

    const placed: PlacedPiece[] = [];
    let cp = 0;
    for (const piece of fixture.pieces) {
        const compressed = piece.compressed ?? false;
        const offset = word.push(compressed ? cp1252Bytes(piece.text) : utf16Bytes(piece.text));
        placed.push({ cpStart: cp, cpEnd: cp + piece.text.length, offset, compressed });
        cp += piece.text.length;
    }

    const text = fixture.pieces.map(piece => piece.text).join('');
    const pairs = new Map<number, readonly [number, number]>();

    // Paragraph formatting: one run per piece-part of each paragraph.
    const paragraphRuns: FixtureRun[] = [];
    let paragraphStart = 0;
    let paragraphNumber = 0;
    for (let index = 0; index < text.length; index++) {
        if (text[index] !== '\r' && text[index] !== '\u0007') {
            continue;
        }

        const properties = fixture.paragraphs?.get(paragraphNumber);
        const data = [...u16(properties?.style ?? 0), ...(properties?.sprms ?? []).flat()];
        for (const [start, end] of byteRanges(placed, paragraphStart, index + 1)) {
            paragraphRuns.push({ start, end, data });
        }

        paragraphStart = index + 1;
        paragraphNumber++;
    }

    const characterRuns = (fixture.characters ?? []).flatMap(run => byteRanges(placed, run.start, run.end)
        .map(([start, end]) => ({ start, end, data: run.sprms.flat() })));

    word.padTo(Math.ceil(word.length / FKP_SIZE) * FKP_SIZE);
    const characterPage = writeCharacterPage(word, characterRuns);
    const paragraphPage = writeParagraphPage(word, paragraphRuns);

    if (fixture.drawing != null) {
        const drawing = fixture.drawing.build(word.push(fixture.drawing.delay ?? []));
        const anchorsAt = table.push(drawing.anchors);
        pairs.set(40, [anchorsAt, drawing.anchors.length]);
        const contentAt = table.push(drawing.content);
        pairs.set(50, [contentAt, drawing.content.length]);
    }

    pairs.set(12, writeBinTable(table, characterRuns, characterPage));
    pairs.set(13, writeBinTable(table, paragraphRuns, paragraphPage));

    const clxAt = table.push(pieceTable(
        placed,
        piece => (piece.compressed ? (piece.offset * 2) | 0x40000000 : piece.offset),
    ));
    pairs.set(33, [clxAt, table.length - clxAt]);

    if (fixture.styles != null) {
        const at = table.push(styleSheet(fixture.styles));
        pairs.set(1, [at, table.length - at]);
    }

    if (fixture.lists != null) {
        const listsAt = table.push([...u16(fixture.lists.length), ...fixture.lists.flatMap(listDefinition)]);
        pairs.set(73, [listsAt, table.length - listsAt]);
        table.push(fixture.lists.flatMap(list => list.levels.flatMap(listLevel)));
        const instances = fixture.lists.flatMap(list => [...u32(list.id), ...new Array<number>(12).fill(0)]);
        const instancesAt = table.push([...u32(fixture.lists.length), ...instances]);
        pairs.set(74, [instancesAt, table.length - instancesAt]);
    }

    writeFib(word, fixture, cp, pairs);

    const tableName = ((fixture.flags ?? 0x0200) & 0x0200) !== 0 ? '1Table' : '0Table';

    return buildCompoundFile({
        WordDocument: Uint8Array.from(word.bytes),
        ...(fixture.omitTableStream === true ? {} : { [tableName]: Uint8Array.from(table.bytes) }),
        ...(fixture.data == null ? {} : { Data: Uint8Array.from(fixture.data) }),
    });
}

export interface Word6Fixture {
    // 8-bit text in the file's code page; a string is Windows-1252 or ASCII.
    readonly text: string | readonly number[];
    // Splits the text into pieces of a piece table at these character positions, stored out of order; none
    // stores it whole.
    readonly pieceBreaks?: readonly number[];
    readonly characters?: readonly FixtureCharacters[];
    readonly languageId?: number;
    readonly ident?: number;
    readonly fib?: number;
    readonly flags?: number;
}

const WORD6_TEXT_AT = 0x300;

// A Word 6 or Word 95 file: a fixed FIB, the text, then the formatting page, its bin table and any piece table,
// all in the WordDocument stream. Character sprms use Word 6's one-byte codes.
export function buildWord6File(fixture: Word6Fixture): Uint8Array<ArrayBuffer> {
    const word = new ByteWriter();
    word.padTo(WORD6_TEXT_AT);
    const bytes = typeof fixture.text === 'string' ? cp1252Bytes(fixture.text) : [...fixture.text];
    const breaks = [0, ...(fixture.pieceBreaks ?? []), bytes.length];
    const pieces: PlacedPiece[] = [];
    if (fixture.pieceBreaks == null) {
        word.push(bytes);
        pieces.push({ cpStart: 0, cpEnd: bytes.length, offset: WORD6_TEXT_AT, compressed: true });
    } else {
        // The pieces go in reverse order, so reading them in stream order would garble the text.
        for (let index = breaks.length - 2; index >= 0; index--) {
            const start = breaks[index] ?? 0;
            const end = breaks[index + 1] ?? 0;
            const offset = word.push(bytes.slice(start, end));
            pieces.unshift({ cpStart: start, cpEnd: end, offset, compressed: true });
        }
    }

    const textEnd = word.length;
    const runs = (fixture.characters ?? []).flatMap(run => byteRanges(pieces, run.start, run.end)
        .map(([start, end]) => ({ start, end, data: run.sprms.flat() })));
    word.padTo(Math.ceil(word.length / FKP_SIZE) * FKP_SIZE);
    const page = writeCharacterPage(word, runs);
    const first = runs.length === 0 ? WORD6_TEXT_AT : Math.min(...runs.map(run => run.start));
    const last = runs.length === 0 ? textEnd : Math.max(...runs.map(run => run.end));
    const binAt = word.push([...u32(first), ...u32(last), ...u16(page)]);
    const clx = pieceTable(pieces, piece => piece.offset);
    const isComplex = fixture.pieceBreaks != null;
    const clxAt = isComplex ? word.push(clx) : 0;

    word.setU16(0, fixture.ident ?? 0xa5dc);
    word.setU16(2, fixture.fib ?? 0x0065);
    word.setU16(0x06, fixture.languageId ?? 0x0409);
    word.setU16(0x0a, (fixture.flags ?? 0) | (isComplex ? 0x0004 : 0));
    word.setU32(0x18, WORD6_TEXT_AT);
    word.setU32(0x1c, isComplex ? WORD6_TEXT_AT : textEnd);
    word.setU32(0x34, bytes.length);
    word.setU32(0xb8, binAt);
    word.setU32(0xbc, 10);
    word.setU32(0x160, clxAt);
    word.setU32(0x164, isComplex ? clx.length : 0);

    return buildCompoundFile({ WordDocument: Uint8Array.from(word.bytes) });
}

function writeFib(
    word: ByteWriter,
    fixture: DocFixture,
    textLength: number,
    pairs: ReadonlyMap<number, readonly [number, number]>,
): void {
    word.setU16(0, fixture.ident ?? 0xa5ec);
    word.setU16(2, fixture.fib ?? 0x00c1);
    word.setU16(0x0a, fixture.flags ?? 0x0200);
    word.setU16(0x20, 14);
    word.setU16(0x3e, 22);
    word.setU32(0x40 + 12, fixture.mainTextLength ?? textLength);
    word.setU16(0x98, FIB_PAIRS);
    for (const [index, [offset, length]] of pairs) {
        word.setU32(PAIRS_AT + index * 8, offset);
        word.setU32(PAIRS_AT + index * 8 + 4, length);
    }
}

// Runs in a formatting page are contiguous, each ending where the next starts, so gaps become runs without
// formatting.
function contiguous(runs: readonly FixtureRun[]): FixtureRun[] {
    const sorted = [...runs].sort((left, right) => left.start - right.start);
    const filled: FixtureRun[] = [];
    for (const run of sorted) {
        const previous = filled.at(-1);
        if (previous != null && previous.end < run.start) {
            filled.push({ start: previous.end, end: run.start, data: undefined });
        }

        filled.push(run);
    }

    return filled;
}

function writeCharacterPage(word: ByteWriter, given: readonly FixtureRun[]): number {
    const runs = contiguous(given);
    const page = new Array<number>(FKP_SIZE).fill(0);
    let dataEnd = FKP_SIZE - 1;
    runs.forEach((run, index) => {
        page.splice(index * 4, 4, ...u32(run.start));
        page.splice((index + 1) * 4, 4, ...u32(run.end));
        if (run.data == null) {
            return;
        }

        const size = run.data.length + 1;
        dataEnd = (dataEnd - size) & ~1;
        page.splice(dataEnd, size, run.data.length, ...run.data);
        page[(runs.length + 1) * 4 + index] = dataEnd / 2;
    });
    page[FKP_SIZE - 1] = runs.length;

    return word.push(page) / FKP_SIZE;
}

function writeParagraphPage(word: ByteWriter, given: readonly FixtureRun[]): number {
    const runs = contiguous(given);
    const page = new Array<number>(FKP_SIZE).fill(0);
    let dataEnd = FKP_SIZE - 1;
    runs.forEach((run, index) => {
        page.splice(index * 4, 4, ...u32(run.start));
        page.splice((index + 1) * 4, 4, ...u32(run.end));
        if (run.data == null) {
            return;
        }

        // An odd length is stored as its count of words less a byte; an even one after a zero byte.
        const encoded = run.data.length % 2 === 1
            ? [(run.data.length + 1) / 2, ...run.data]
            : [0, run.data.length / 2, ...run.data];
        dataEnd = (dataEnd - encoded.length) & ~1;
        page.splice(dataEnd, encoded.length, ...encoded);
        page[(runs.length + 1) * 4 + index * PARAGRAPH_ENTRY_SIZE] = dataEnd / 2;
    });
    page[FKP_SIZE - 1] = runs.length;

    return word.push(page) / FKP_SIZE;
}

function writeBinTable(
    table: ByteWriter,
    runs: readonly { readonly start: number; readonly end: number }[],
    page: number,
): readonly [number, number] {
    const start = runs[0]?.start ?? 0;
    const end = runs.at(-1)?.end ?? 0;
    const at = table.push([...u32(start), ...u32(end), ...u32(page)]);

    return [at, 12];
}

function styleSheet(styles: readonly (FixtureStyle | undefined)[]): number[] {
    const header = [...u16(styles.length), ...u16(10), ...new Array<number>(14).fill(0)];
    const bytes = [...u16(header.length), ...header];
    for (const style of styles) {
        if (style == null) {
            bytes.push(...u16(0));
            continue;
        }

        const kind = style.kind ?? 1;
        const base = [
            ...u16(style.sti),
            ...u16(kind | ((style.base ?? 0x0fff) << 4)),
            ...u16(kind === 1 ? 2 : 1),
            ...u16(0),
            ...u16(0),
        ];
        const name = [...u16(style.name.length), ...utf16Bytes(style.name), 0, 0];
        const upxs: number[][] = kind === 1
            ? [[...u16(0), ...(style.paragraphSprms ?? []).flat()], (style.characterSprms ?? []).flat()]
            : [(style.characterSprms ?? []).flat()];
        const body = [...base, ...name];
        for (const upx of upxs) {
            if (body.length % 2 === 1) {
                body.push(0);
            }

            body.push(...u16(upx.length), ...upx);
        }

        bytes.push(...u16(body.length), ...body);
    }

    return bytes;
}

function listDefinition(list: FixtureList): number[] {
    const isSimple = list.levels.length === 1;

    return [...u32(list.id), ...u32(0), ...new Array<number>(18).fill(0xff), isSimple ? 1 : 0, 0];
}

function listLevel(level: FixtureListLevel): number[] {
    const header = [
        ...u32(level.start ?? 1), level.format, 0, ...new Array<number>(9).fill(0), 0,
        ...u32(0), ...u32(0), 0, 0, 0, 0,
    ];

    return [...header, ...u16(1), ...u16(0)];
}

// The Windows-1252 bytes of the text; the tests use only the punctuation listed here beyond Latin-1.
function cp1252Bytes(text: string): number[] {
    const high = new Map([
        [0x20ac, 0x80], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2013, 0x96], [0x2014, 0x97],
    ]);

    return [...text].map(character => high.get(character.charCodeAt(0)) ?? character.charCodeAt(0) & 0xff);
}

function utf16Bytes(text: string): number[] {
    return [...text].flatMap(character => u16(character.charCodeAt(0)));
}
