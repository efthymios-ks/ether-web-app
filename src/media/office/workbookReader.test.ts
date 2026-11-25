import { describe, expect, it } from 'vitest';
import { sheetJsWorkbookParser } from './sheetJs.js';
import { buildWorkbookFile } from './testing/compoundFixtures.js';
import { columnName, readWorkbook, visibleSheetsOf, WorkbookError } from './workbookReader.js';
import type { Sheet, WorkbookParser } from './workbookReader.js';

// The workbook reader with the parser in use, SheetJS's, reading workbooks SheetJS writes; stand-ins show what the
// reader does around any parser.

function texts(sheet: Sheet | undefined): (string | undefined)[][] {
    return (sheet?.rows ?? []).map(row => row.map(cell => cell?.text));
}

describe('readWorkbook', () => {
    it('reads every sheet in workbook order, its cells as Excel shows them', () => {
        // Arrange
        const bytes = buildWorkbookFile([
            { name: 'Q1', rows: [['Item', 'Price'], ['Tea', 2.5]] },
            { name: 'Q2', rows: [['Item', 'Price'], ['Coffee', 3]] },
        ]);

        // Act
        const workbook = readWorkbook(bytes, sheetJsWorkbookParser);

        // Assert
        expect(workbook.sheets.map(sheet => sheet.name)).toEqual(['Q1', 'Q2']);
        expect(texts(workbook.sheets[0])).toEqual([['Item', 'Price'], ['Tea', '2.5']]);
        expect(texts(workbook.sheets[1])).toEqual([['Item', 'Price'], ['Coffee', '3']]);
    });

    it('marks numbers and dates, which line up on the right, and gives an empty cell no value', () => {
        // Arrange
        const rows = [['Name', 42, new Date(Date.UTC(2026, 10, 28)), null]];
        const bytes = buildWorkbookFile([{ name: 'Data', rows }]);

        // Act
        const row = readWorkbook(bytes, sheetJsWorkbookParser).sheets[0]?.rows[0];

        // Assert
        expect(row?.map(cell => cell?.isNumber)).toEqual([false, true, true, undefined]);
    });

    it('starts at the corner of the used range and keeps its place', () => {
        // Arrange
        const bytes = buildWorkbookFile([{ name: 'Data', rows: [['A'], ['B']], origin: 'C5' }]);

        // Act
        const sheet = readWorkbook(bytes, sheetJsWorkbookParser).sheets[0];

        // Assert
        expect([sheet?.firstRow, sheet?.firstColumn, sheet?.rowCount, sheet?.columnCount]).toEqual([4, 2, 2, 1]);
        expect(texts(sheet)).toEqual([['A'], ['B']]);
    });

    it('reads only the first rows and columns of a large sheet, and keeps its whole size', () => {
        // Arrange
        const rows = Array.from({ length: 30 }, (_value, row) => (
            Array.from({ length: 12 }, (_value, column) => row * 100 + column)
        ));
        const bytes = buildWorkbookFile([{ name: 'Big', rows }]);

        // Act
        const sheet = readWorkbook(bytes, sheetJsWorkbookParser, { rows: 10, columns: 5 }).sheets[0];

        // Assert
        expect(sheet?.rows).toHaveLength(10);
        expect(sheet?.rows[0]).toHaveLength(5);
        expect(sheet?.rows[9]?.[4]?.text).toBe('904');
        expect([sheet?.rowCount, sheet?.columnCount]).toEqual([30, 12]);
    });

    it('gives an empty sheet no rows', () => {
        // Arrange
        const bytes = buildWorkbookFile([{ name: 'Empty', rows: [] }, { name: 'Full', rows: [['x']] }]);

        // Act
        const sheet = readWorkbook(bytes, sheetJsWorkbookParser).sheets[0];

        // Assert
        expect([sheet?.rows.length, sheet?.rowCount, sheet?.columnCount]).toEqual([0, 0, 0]);
    });

    it('reads Excel 97–2003 workbooks and binary workbooks as well', () => {
        // Arrange
        const sheets = [{ name: 'Old', rows: [['Name', 'Count'], ['Pens', 4]] }];

        // Act
        const formats = (['biff8', 'xlsb'] as const)
            .map(format => readWorkbook(buildWorkbookFile(sheets, format), sheetJsWorkbookParser))
            .map(workbook => texts(workbook.sheets[0]));

        // Assert
        expect(formats).toEqual([
            [['Name', 'Count'], ['Pens', '4']],
            [['Name', 'Count'], ['Pens', '4']],
        ]);
    });

    it('reads a table saved as CSV under an Excel name', () => {
        // Arrange
        const bytes = new TextEncoder().encode('Name,Count\nPens,4\n');

        // Act
        const sheet = readWorkbook(bytes, sheetJsWorkbookParser).sheets[0];

        // Assert
        expect(texts(sheet)).toEqual([['Name', 'Count'], ['Pens', '4']]);
    });

    it('turns down bytes that are no workbook', () => {
        // Arrange
        const binary = Uint8Array.from([0x00, 0x01, 0x02, 0xff, 0x00, 0x10]);

        // Act & Assert
        expect(() => readWorkbook(binary, sheetJsWorkbookParser)).toThrow(WorkbookError);
    });
});

describe('readWorkbook with a stand-in parser', () => {
    // Keeps what it was asked and answers with one empty sheet, or fails as told.
    function scriptedParser(failure?: Error): WorkbookParser & { readonly limits: unknown[] } {
        const limits: unknown[] = [];

        return {
            limits,
            parse: (_bytes, given) => {
                limits.push(given);
                if (failure != null) {
                    throw failure;
                }

                return { sheets: [] };
            },
        };
    }

    it('asks the parser for no more rows and columns than the limits', () => {
        // Arrange
        const parser = scriptedParser();

        // Act
        readWorkbook(new TextEncoder().encode('a,b'), parser);
        readWorkbook(new TextEncoder().encode('a,b'), parser, { rows: 3, columns: 2 });

        // Assert
        expect(parser.limits).toEqual([{ rows: 500, columns: 50 }, { rows: 3, columns: 2 }]);
    });

    it('turns a parser failure into a WorkbookError with its message', () => {
        // Arrange
        const parser = scriptedParser(new Error('Unsupported file'));

        // Act
        const read = (): unknown => readWorkbook(new TextEncoder().encode('a,b'), parser);

        // Assert
        expect(read).toThrow(WorkbookError);
        expect(read).toThrow('Unsupported file');
    });

    it('never asks the parser about bytes that are no workbook', () => {
        // Arrange
        const parser = scriptedParser();

        // Act
        const read = (): unknown => readWorkbook(Uint8Array.of(0x00, 0x01, 0xff), parser);

        // Assert
        expect(read).toThrow(WorkbookError);
        expect(parser.limits).toEqual([]);
    });
});

describe('visibleSheetsOf', () => {
    it('leaves hidden sheets out, unless every sheet is hidden', () => {
        // Arrange
        const bytes = buildWorkbookFile([
            { name: 'Shown', rows: [['a']] },
            { name: 'Rates', rows: [['b']], hidden: true },
        ]);
        const workbook = readWorkbook(bytes, sheetJsWorkbookParser);
        const allHidden = { sheets: workbook.sheets.map(sheet => ({ ...sheet, hidden: true })) };

        // Act & Assert
        expect(visibleSheetsOf(workbook).map(sheet => sheet.name)).toEqual(['Shown']);
        expect(visibleSheetsOf(allHidden).map(sheet => sheet.name)).toEqual(['Shown', 'Rates']);
    });
});

describe('columnName', () => {
    it('names columns as Excel does', () => {
        // Act & Assert
        expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName))
            .toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
    });
});
