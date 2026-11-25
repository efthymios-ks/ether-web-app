import { EXCEL_DEFAULT_PASSWORD, readWorkbookEncryption } from '../../media/office/encryption/officeEncryption.js';
import { sheetJsWorkbookParser } from '../../media/office/sheetJs.js';
import {
    columnName,
    MAX_SHEET_COLUMNS,
    MAX_SHEET_ROWS,
    readWorkbook,
    visibleSheetsOf,
    WorkbookError,
} from '../../media/office/workbookReader.js';
import type {
    Sheet,
    SheetCell,
    SheetLimits,
    Workbook,
    WorkbookParser,
} from '../../media/office/workbookReader.js';
import { h, setTranslatedAttribute, setTranslation } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRenderer, DocumentRequest, DocumentView } from './documentTypes.js';
import { unlockOfficeFileAsync } from './officeUnlock.js';
import type { OfficeUnlockOptions } from './officeUnlock.js';

// An Excel workbook, just opened: one sheet at a time as a plain table, with Excel's column letters and row
// numbers, and the sheets to switch between under it when there are several. A large sheet shows its first rows
// and columns, and says so. A workbook locked with a password asks for it first.

// The whole file is read into memory, and a workbook unpacks to many times its size.
export const MAX_WORKBOOK_BYTES = 25 * 1024 * 1024;

export const WORKBOOK_UNREADABLE_TEXT: Translation = Object.freeze({ key: 'documents.workbook.unreadable' });
export const WORKBOOK_EMPTY_TEXT: Translation = Object.freeze({ key: 'documents.workbook.empty' });
export const SHEET_EMPTY_TEXT: Translation = Object.freeze({ key: 'documents.workbook.sheetEmpty' });

const UNLOCK_OPTIONS: OfficeUnlockOptions = Object.freeze({
    texts: Object.freeze({
        unsupported: 'documents.workbook.encryptionUnsupported',
        cancelled: Object.freeze({ key: 'documents.workbook.passwordCancelled' }),
        damaged: WORKBOOK_UNREADABLE_TEXT,
    }),
    // Excel tries its own password before asking, for workbooks only protected against changes.
    silentPassword: EXCEL_DEFAULT_PASSWORD,
});

// "Showing the first 500 of 12,345 rows." when only part of the sheet shows; undefined when all of it does.
export function sheetNote(sheet: Sheet): Translation | undefined {
    const shownRows = sheet.rows.length;
    const shownColumns = sheet.rows[0]?.length ?? 0;
    const isRowsCut = shownRows < sheet.rowCount;
    const isColumnsCut = shownColumns < sheet.columnCount;
    const params = { shownRows, rows: sheet.rowCount, shownColumns, columns: sheet.columnCount };
    if (isRowsCut && isColumnsCut) {
        return { key: 'documents.workbook.rowsAndColumnsCut', params };
    }

    if (isRowsCut) {
        return { key: 'documents.workbook.rowsCut', params };
    }

    return isColumnsCut ? { key: 'documents.workbook.columnsCut', params } : undefined;
}

// Cells keep to one line, as in Excel, so a column is as wide as its widest value; longer text wraps in a column
// of reading width instead.
const LONG_CELL_CHARACTERS = 40;

function createCell(cell: SheetCell | undefined): HTMLTableCellElement {
    if (cell == null) {
        return h('td');
    }

    const type = cell.isNumber ? 'number' : cell.text.length > LONG_CELL_CHARACTERS ? 'long' : 'text';

    return h('td', { text: cell.text, dataset: { type } });
}

function createSheetTable(sheet: Sheet): HTMLElement {
    if (sheet.rows.length === 0) {
        return h('p', { class: 'workbook-empty', translation: SHEET_EMPTY_TEXT });
    }

    const columnCount = sheet.rows[0]?.length ?? 0;
    const columns = Array.from({ length: columnCount }, (_value, index) => (
        h('th', { attrs: { scope: 'col' }, text: columnName(sheet.firstColumn + index) })
    ));
    const rows = sheet.rows.map((cells, index) => h('tr', {
        children: [
            h('th', { attrs: { scope: 'row' }, text: String(sheet.firstRow + index + 1) }),
            ...cells.map(createCell),
        ],
    }));

    const header = h('tr', { children: [h('td', { class: 'workbook-corner' }), ...columns] });

    return h('table', {
        class: 'workbook-table',
        children: [h('thead', { children: [header] }), h('tbody', { children: rows })],
    });
}

export function createWorkbookView(workbook: Workbook, name: string): DocumentView {
    const sheets = visibleSheetsOf(workbook);
    const scroller = h('div', { class: 'workbook-sheet', attrs: { tabindex: 0, role: 'region' } });
    const note = h('p', { class: 'document-note workbook-note' });
    const buttons = sheets.map((sheet, index) => h('button', {
        class: 'segment workbook-sheet-button',
        text: sheet.name,
        dataset: { sheet: String(index) },
        attrs: { 'type': 'button', 'aria-pressed': 'false' },
        on: { click: () => show(index) },
    }));
    const group = h('div', {
        class: 'segmented',
        translatedAttrs: { 'aria-label': 'documents.workbook.sheets' },
        attrs: { role: 'group' },
        children: buttons,
    });
    const switcher = sheets.length < 2 ? null : h('div', { class: 'workbook-sheets', children: [group] });

    function show(index: number): void {
        const sheet = sheets[index];
        if (sheet == null) {
            return;
        }

        scroller.replaceChildren(createSheetTable(sheet));
        setTranslatedAttribute(scroller, 'aria-label', {
            key: 'documents.workbook.sheet',
            params: { sheet: sheet.name, name },
        });
        scroller.scrollTo?.({ top: 0, left: 0 });
        const text = sheetNote(sheet);
        if (text != null) {
            setTranslation(note, text);
        }

        note.hidden = text == null;
        for (const button of buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.sheet === String(index)));
        }
    }

    // While the focused sheet is wider than its view, the left and right arrows scroll it, as in any scrolling
    // area, rather than move the viewer to the next file.
    scroller.addEventListener('keydown', event => {
        const isSideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        if (isSideways && scroller.scrollWidth > scroller.clientWidth) {
            event.stopPropagation();
        }
    });

    const element = h('div', {
        class: 'workbook-document',
        dataset: { sheets: String(sheets.length) },
        children: [scroller, note, switcher],
    });
    show(0);

    return {
        element,
        dispose: () => {
            scroller.replaceChildren();
        },
    };
}

const DEFAULT_LIMITS: SheetLimits = Object.freeze({ rows: MAX_SHEET_ROWS, columns: MAX_SHEET_COLUMNS });

export function createWorkbookRenderer(
    parser: WorkbookParser,
    limits: SheetLimits = DEFAULT_LIMITS,
): DocumentRenderer {
    const readOrFail = (bytes: Uint8Array): Workbook => {
        try {
            return readWorkbook(bytes, parser, limits);
        } catch (error) {
            if (error instanceof WorkbookError) {
                throw new DocumentError('unreadable', WORKBOOK_UNREADABLE_TEXT);
            }

            throw error;
        }
    };

    return {
        maxBytes: MAX_WORKBOOK_BYTES,
        renderAsync: async (request: DocumentRequest) => {
            const bytes = new Uint8Array(await request.file.arrayBuffer());
            if (bytes.length === 0) {
                throw new DocumentError('unreadable', WORKBOOK_EMPTY_TEXT);
            }

            const encryption = readWorkbookEncryption(bytes);
            const plain = encryption == null
                ? bytes
                : await unlockOfficeFileAsync(encryption, request, UNLOCK_OPTIONS);

            return createWorkbookView(readOrFail(plain), request.name);
        },
    };
}

// The workbook library in use is SheetJS.
export const workbookRenderer: DocumentRenderer = createWorkbookRenderer(sheetJsWorkbookParser);
