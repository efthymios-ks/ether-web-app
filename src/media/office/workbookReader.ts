import { mayBeText } from '../textSniff.js';
import { hasCompoundSignature } from './compoundSignature.js';

// The sheets of an Excel workbook (.xlsx, .xlsm, .xlsb, .xls and their templates), read by a WorkbookParser as
// text the way Excel shows each cell. Only the start of a large sheet is read, so a phone stays responsive: its
// first rows and columns, with the size of the whole sheet. Macros never run; formulas show their stored results.

export const MAX_SHEET_ROWS = 500;
export const MAX_SHEET_COLUMNS = 50;

export interface SheetLimits {
    readonly rows: number;
    readonly columns: number;
}

const DEFAULT_LIMITS: SheetLimits = Object.freeze({ rows: MAX_SHEET_ROWS, columns: MAX_SHEET_COLUMNS });

export interface SheetCell {
    readonly text: string;
    // Numbers and dates, which line up on the right as in Excel.
    readonly isNumber: boolean;
}

export interface Sheet {
    readonly name: string;
    // Hidden, or very hidden, which Excel shows only through its code editor.
    readonly hidden: boolean;
    // The row and column, counting from 0, of the top left corner of the sheet's used range.
    readonly firstRow: number;
    readonly firstColumn: number;
    // The cells shown, row by row from that corner; an empty cell is undefined.
    readonly rows: readonly (readonly (SheetCell | undefined)[])[];
    // The size of the whole used range, of which `rows` may hold only the start.
    readonly rowCount: number;
    readonly columnCount: number;
}

export interface Workbook {
    readonly sheets: readonly Sheet[];
}

// What the workbook view needs of a spreadsheet library, so the library can be replaced; the workbook renderer
// passes SheetJS's (sheetJs.ts).
export interface WorkbookParser {
    // The sheets in workbook order, of each at most the rows and columns of `limits`. Throws when the bytes are no
    // workbook it can read.
    parse(bytes: Uint8Array, limits: SheetLimits): Workbook;
}

export class WorkbookError extends Error {
    override readonly name = 'WorkbookError';
}

const ZIP_SIGNATURE: readonly number[] = Object.freeze([0x50, 0x4b, 0x03, 0x04]);

// A workbook is a ZIP package (.xlsx, .xlsm, .xlsb) or a compound file (.xls); many programs also save tables
// as CSV, HTML or XML under an Excel name, which a parser reads too. Other bytes are no workbook.
function mayBeWorkbook(bytes: Uint8Array): boolean {
    const isZip = ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte);

    return isZip || hasCompoundSignature(bytes) || mayBeText(bytes.subarray(0, 8 * 1024));
}

// "A" for column 0, "Z" for 25, "AA" for 26, as Excel names columns.
export function columnName(index: number): string {
    let name = '';
    for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
        name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
    }

    return name;
}

// The sheets in workbook order, from bytes that need no password. Throws a WorkbookError when the bytes are no
// workbook the parser can read.
export function readWorkbook(
    bytes: Uint8Array,
    parser: WorkbookParser,
    limits: SheetLimits = DEFAULT_LIMITS,
): Workbook {
    if (!mayBeWorkbook(bytes)) {
        throw new WorkbookError('The file is not a workbook.');
    }

    try {
        return parser.parse(bytes, limits);
    } catch (error) {
        throw new WorkbookError(error instanceof Error ? error.message : 'The workbook can’t be read.');
    }
}

// The sheets Excel shows as tabs: every sheet that isn't hidden, or every sheet when all of them are.
export function visibleSheetsOf(workbook: Workbook): readonly Sheet[] {
    const visible = workbook.sheets.filter(sheet => !sheet.hidden);

    return visible.length > 0 ? visible : workbook.sheets;
}
