import * as XLSX from 'xlsx';
import type { CompoundFile, CompoundFileCodec } from './compoundFile.js';
import type { Sheet, SheetCell, SheetLimits, WorkbookParser } from './workbookReader.js';

// CompoundFileCodec and WorkbookParser on SheetJS, the only module that imports it. It loads with the Word and
// Excel views, never at start-up.

// SheetJS's compound-file reader ships untyped; this declares the part used.
interface CompoundEntry {
    readonly name: string;
    readonly type: number;
    size: number;
    content?: ArrayLike<number>;
}

interface CompoundContainer {
    readonly FullPaths: readonly string[];
    readonly FileIndex: readonly CompoundEntry[];
}

interface CompoundLibrary {
    read(data: Uint8Array, options: { readonly type: 'array' }): CompoundContainer;
    find(container: CompoundContainer, path: string): CompoundEntry | null;
    write(
        container: CompoundContainer,
        options: { readonly type: 'array'; readonly fileType: 'cfb' },
    ): ArrayLike<number> | ArrayBuffer;
    readonly utils: {
        cfb_del(container: CompoundContainer, path: string): boolean;
    };
}

const compound = XLSX.CFB as unknown as CompoundLibrary;

// The entry type of a stream, as against a storage (a folder) or the root.
const STREAM_ENTRY = 2;

// A plain Uint8Array over the bytes. Under Node, SheetJS hands out Buffers, whose slice() shares memory rather
// than copying, so they are viewed as plain arrays, whose slices are copies.
function toBytes(content: ArrayLike<number> | ArrayBuffer): Uint8Array {
    if (content instanceof ArrayBuffer) {
        return new Uint8Array(content);
    }

    return content instanceof Uint8Array
        ? new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
        : Uint8Array.from(content);
}

function findEntry(container: CompoundContainer, name: string): CompoundEntry | undefined {
    return compound.find(container, `/${name}`) ?? undefined;
}

function toCompoundFile(container: CompoundContainer): CompoundFile {
    return {
        paths: container.FullPaths,
        readStream: name => {
            const entry = findEntry(container, name);
            if (entry == null || entry.type !== STREAM_ENTRY || entry.content == null) {
                return undefined;
            }

            return toBytes(entry.content);
        },
        hasEntry: name => findEntry(container, name) != null,
    };
}

function rewrite(bytes: Uint8Array, changes: ReadonlyMap<string, Uint8Array | undefined>): Uint8Array {
    const container = compound.read(bytes, { type: 'array' });
    for (const [name, content] of changes) {
        if (content == null) {
            compound.utils.cfb_del(container, `/${name}`);
            continue;
        }

        const entry = findEntry(container, name);
        if (entry != null && entry.type === STREAM_ENTRY) {
            entry.content = content;
            entry.size = content.length;
        }
    }

    return toBytes(compound.write(container, { type: 'array', fileType: 'cfb' }));
}

export const sheetJsCompoundFiles: CompoundFileCodec = Object.freeze({
    read: (bytes: Uint8Array) => toCompoundFile(compound.read(bytes, { type: 'array' })),
    rewrite,
});

function isSheetHidden(workbook: XLSX.WorkBook, name: string): boolean {
    const metadata = (workbook.Workbook?.Sheets ?? []).find(entry => entry.name === name);

    return metadata?.Hidden === 1 || metadata?.Hidden === 2;
}

function cellAt(worksheet: XLSX.WorkSheet, row: number, column: number): XLSX.CellObject | undefined {
    const dense = (worksheet as { '!data'?: (XLSX.CellObject | undefined)[][] })['!data'];
    if (dense != null) {
        return dense[row]?.[column];
    }

    return worksheet[XLSX.utils.encode_cell({ r: row, c: column })] as XLSX.CellObject | undefined;
}

function readCell(cell: XLSX.CellObject | undefined): SheetCell | undefined {
    if (cell == null || cell.t === 'z') {
        return undefined;
    }

    const text = XLSX.utils.format_cell(cell);

    return text === '' ? undefined : { text, isNumber: cell.t === 'n' || cell.t === 'd' };
}

function readSheet(workbook: XLSX.WorkBook, name: string, limits: SheetLimits): Sheet {
    const worksheet = workbook.Sheets[name];
    const hidden = isSheetHidden(workbook, name);
    const reference = worksheet?.['!ref'];
    if (worksheet == null || reference == null) {
        return { name, hidden, firstRow: 0, firstColumn: 0, rows: [], rowCount: 0, columnCount: 0 };
    }

    // SheetJS reads only the first rows it is asked for and keeps the whole range beside them.
    const range = XLSX.utils.decode_range(reference);
    const full = XLSX.utils.decode_range((worksheet['!fullref'] as string | undefined) ?? reference);
    const lastRow = Math.min(range.e.r, range.s.r + limits.rows - 1);
    const lastColumn = Math.min(range.e.c, range.s.c + limits.columns - 1);
    const rows: (SheetCell | undefined)[][] = [];
    for (let row = range.s.r; row <= lastRow; row++) {
        const cells: (SheetCell | undefined)[] = [];
        for (let column = range.s.c; column <= lastColumn; column++) {
            cells.push(readCell(cellAt(worksheet, row, column)));
        }

        rows.push(cells);
    }

    return {
        name,
        hidden,
        firstRow: range.s.r,
        firstColumn: range.s.c,
        rows,
        rowCount: full.e.r - range.s.r + 1,
        columnCount: full.e.c - range.s.c + 1,
    };
}

// Each cell as text the way Excel shows it; formulas show their stored results and macros are never read.
export const sheetJsWorkbookParser: WorkbookParser = Object.freeze({
    parse: (bytes: Uint8Array, limits: SheetLimits) => {
        const workbook = XLSX.read(bytes, {
            type: 'array',
            cellDates: true,
            dense: true,
            sheetRows: limits.rows,
            bookVBA: false,
            cellStyles: false,
        });

        return { sheets: workbook.SheetNames.map(name => readSheet(workbook, name, limits)) };
    },
});
