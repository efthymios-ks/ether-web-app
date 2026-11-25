import { describe, expect, it } from 'vitest';
import { sheetJsWorkbookParser } from '../../media/office/sheetJs.js';
import { buildCompoundFile, buildWorkbookOf } from '../../media/office/testing/compoundFixtures.js';
import {
    buildAgileEncryptedAsync,
    buildEncryptedWorkbook,
    buildTinyXlsx,
} from '../../media/office/testing/encryptionFixtures.js';
import { setLanguage, t, toDisplayString } from '../localization/translations.js';
import type { DisplayText } from '../localization/translationTypes.js';
import { createDocumentStage } from './documentStage.js';
import type { DocumentStage } from './documentStage.js';
import type { DocumentRenderer } from './documentTypes.js';
import {
    createWorkbookRenderer,
    createWorkbookView,
    MAX_WORKBOOK_BYTES,
    SHEET_EMPTY_TEXT,
    sheetNote,
    WORKBOOK_EMPTY_TEXT,
    WORKBOOK_UNREADABLE_TEXT,
    workbookRenderer,
} from './workbookDocument.js';

// An Excel workbook in the viewer's stage: each sheet a plain table, a switcher for several sheets, a note when
// only part of a sheet shows, and the password prompt for a locked workbook. SheetJS is the real one, reading
// small workbooks it writes itself.

function fallbackElement(text: DisplayText): HTMLElement {
    return Object.assign(document.createElement('p'), { className: 'fallback', textContent: toDisplayString(text) });
}

function openStage(bytes: Uint8Array, name: string, renderer: DocumentRenderer = workbookRenderer): DocumentStage {
    const loadAsync = async (): Promise<DocumentRenderer> => renderer;
    const stage = createDocumentStage({
        kind: 'workbook',
        file: new Blob([Uint8Array.from(bytes)]),
        name,
        createFallback: text => fallbackElement(text),
        renderers: {
            text: loadAsync,
            markdown: loadAsync,
            html: loadAsync,
            pdf: loadAsync,
            tiff: loadAsync,
            word: loadAsync,
            workbook: loadAsync,
        },
    });
    document.body.append(stage.element);

    return stage;
}

async function waitForAsync(isReady: () => boolean): Promise<void> {
    for (let turn = 0; turn < 400 && !isReady(); turn++) {
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

async function openedAsync(stage: DocumentStage): Promise<void> {
    await waitForAsync(() => ['shown', 'failed', 'password', 'closed'].includes(stage.element.dataset.state ?? ''));
}

function submitPassword(stage: DocumentStage, password: string): void {
    const input = stage.element.querySelector<HTMLInputElement>('.password-prompt-input');
    if (input != null) {
        input.value = password;
    }

    stage.element.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
}

function cellTexts(stage: DocumentStage): string[][] {
    return [...stage.element.querySelectorAll('.workbook-table tr')]
        .map(row => [...row.children].map(cell => cell.textContent ?? ''));
}

function fallbackText(stage: DocumentStage): string | null | undefined {
    return stage.element.querySelector('.fallback')?.textContent;
}

describe('workbookRenderer', () => {
    it('shows the first sheet as a table with Excel’s column letters and row numbers', async () => {
        // Arrange
        const bytes = buildWorkbookOf({ Prices: [['Item', 'Price'], ['Tea', 2.5]] });

        // Act
        const stage = openStage(bytes, 'prices.xlsx');
        await openedAsync(stage);
        const rows = cellTexts(stage);
        const types = [...stage.element.querySelectorAll('tbody tr:last-child td')]
            .map(cell => cell.getAttribute('data-type'));
        const hasSwitcher = stage.element.querySelector('.workbook-sheets') != null;
        stage.dispose();

        // Assert
        expect(rows).toEqual([['', 'A', 'B'], ['1', 'Item', 'Price'], ['2', 'Tea', '2.5']]);
        expect(types).toEqual(['text', 'number']);
        expect(hasSwitcher).toBe(false);
    });

    it('switches between the sheets of a workbook with several', async () => {
        // Arrange
        const bytes = buildWorkbookOf({ Q1: [['January']], Q2: [['April']] });
        const stage = openStage(bytes, 'quarters.xlsx');
        await openedAsync(stage);
        const buttons = [...stage.element.querySelectorAll<HTMLButtonElement>('.workbook-sheet-button')];

        // Act
        buttons[1]?.click();
        const rows = cellTexts(stage);
        const pressed = buttons.map(button => button.getAttribute('aria-pressed'));
        const label = stage.element.querySelector('.workbook-sheet')?.getAttribute('aria-label');
        stage.dispose();

        // Assert
        expect(buttons.map(button => button.textContent)).toEqual(['Q1', 'Q2']);
        expect(rows).toEqual([['', 'A'], ['1', 'April']]);
        expect(pressed).toEqual(['false', 'true']);
        expect(label).toBe('Sheet Q2 of quarters.xlsx');
    });

    it('shows the first rows and columns of a large sheet and says how much there is', async () => {
        // Arrange
        const rows = Array.from({ length: 6 }, (_value, row) => [row, row, row, row]);
        const renderer = createWorkbookRenderer(sheetJsWorkbookParser, { rows: 3, columns: 2 });

        // Act
        const stage = openStage(buildWorkbookOf({ Big: rows }), 'big.xlsx', renderer);
        await openedAsync(stage);
        const shown = cellTexts(stage);
        const note = stage.element.querySelector('.workbook-note')?.textContent;
        stage.dispose();

        // Assert
        expect(shown).toEqual([['', 'A', 'B'], ['1', '0', '0'], ['2', '1', '1'], ['3', '2', '2']]);
        expect(note).toBe('Showing the first 3 of 6 rows and the first 2 of 4 columns.');
    });

    it('says when a sheet is empty', async () => {
        // Arrange
        const bytes = buildWorkbookOf({ Empty: [], Full: [['x']] });

        // Act
        const stage = openStage(bytes, 'mixed.xlsx');
        await openedAsync(stage);
        const text = stage.element.querySelector('.workbook-empty')?.textContent;
        stage.dispose();

        // Assert
        expect(text).toBe(t(SHEET_EMPTY_TEXT));
    });

    it('opens a workbook locked with Agile encryption after a wrong password and then the right one', async () => {
        // Arrange
        const locked = await buildAgileEncryptedAsync({ password: 'secret', plain: buildTinyXlsx([['Locked']]) });
        const stage = openStage(locked, 'locked.xlsx');
        await openedAsync(stage);

        // Act
        submitPassword(stage, 'wrong');
        await waitForAsync(() => stage.element.querySelector('[data-reason="incorrect"]') != null);
        const retry = stage.element.querySelector('.password-prompt-message')?.textContent;
        submitPassword(stage, 'secret');
        await waitForAsync(() => stage.element.dataset.state === 'shown');
        const rows = cellTexts(stage);
        stage.dispose();

        // Assert
        expect(retry).toBe('That password is incorrect. Try again.');
        expect(rows).toEqual([['', 'A'], ['1', 'Locked']]);
    });

    it('stays closed after Cancel', async () => {
        // Arrange
        const locked = await buildAgileEncryptedAsync({ password: 'secret', plain: buildTinyXlsx([['Locked']]) });
        const stage = openStage(locked, 'locked.xlsx');
        await openedAsync(stage);

        // Act
        stage.element.querySelector<HTMLButtonElement>('[data-action="password-cancel"]')?.click();
        await waitForAsync(() => stage.element.dataset.state === 'closed');
        const text = stage.element.textContent;
        stage.dispose();

        // Assert
        expect(text).toContain('It stays closed until its password is entered.');
    });

    it('opens an Excel 97–2003 workbook locked with RC4, and one with only Excel’s own password', async () => {
        // Arrange
        const locked = buildEncryptedWorkbook([['Old', 'Locked']], 'secret', 'rc4');
        const writeProtected = buildEncryptedWorkbook([['Read', 'only']], 'VelvetSweatshop', 'cryptoapi');
        const lockedStage = openStage(locked, 'locked.xls');
        const protectedStage = openStage(writeProtected, 'protected.xls');
        await openedAsync(lockedStage);
        await openedAsync(protectedStage);

        // Act
        const asked = lockedStage.element.dataset.state;
        submitPassword(lockedStage, 'secret');
        await waitForAsync(() => lockedStage.element.dataset.state === 'shown');
        const lockedRows = cellTexts(lockedStage);
        const protectedRows = cellTexts(protectedStage);
        lockedStage.dispose();
        protectedStage.dispose();

        // Assert
        expect(asked).toBe('password');
        expect(lockedRows).toEqual([['', 'A', 'B'], ['1', 'Old', 'Locked']]);
        expect(protectedRows).toEqual([['', 'A', 'B'], ['1', 'Read', 'only']]);
    });

    it('says plainly when a workbook’s encryption can’t be opened here', async () => {
        // Arrange
        const rightsManaged = buildCompoundFile({
            '\u0006DataSpaces/DataSpaceMap': Uint8Array.of(1),
            '\u0009DRMContent': Uint8Array.of(2),
        });

        // Act
        const stage = openStage(rightsManaged, 'managed.xlsx');
        await openedAsync(stage);
        const text = fallbackText(stage);
        stage.dispose();

        // Assert
        expect(text).toBe('This workbook’s encryption isn’t supported. '
            + 'It is protected with Information Rights Management, which only Office can open.');
    });

    it('says a damaged or empty file can’t be shown', async () => {
        // Arrange
        const damaged = Uint8Array.from([0x00, 0x01, 0x02, 0x03, 0xff, 0x00]);
        const cut = buildWorkbookOf({ Data: [['x']] }).slice(0, 60);

        // Act
        const stages = [
            openStage(damaged, 'damaged.xlsx'),
            openStage(cut, 'cut.xlsx'),
            openStage(new Uint8Array(), 'empty.xls'),
        ];
        await Promise.all(stages.map(openedAsync));
        const texts = stages.map(fallbackText);
        stages.forEach(stage => stage.dispose());

        // Assert
        expect(texts).toEqual([t(WORKBOOK_UNREADABLE_TEXT), t(WORKBOOK_UNREADABLE_TEXT), t(WORKBOOK_EMPTY_TEXT)]);
    });

    it('refuses a workbook larger than this device opens', () => {
        // Act & Assert
        expect(workbookRenderer.maxBytes).toBe(MAX_WORKBOOK_BYTES);
        expect(MAX_WORKBOOK_BYTES).toBe(25 * 1024 * 1024);
    });
});

describe('createWorkbookView', () => {
    const workbook = {
        sheets: [{
            name: 'Notes',
            hidden: false,
            firstRow: 0,
            firstColumn: 0,
            rows: [[{ text: 'Short', isNumber: false }, { text: 'x'.repeat(41), isNumber: false }]],
            rowCount: 1,
            columnCount: 2,
        }],
    };

    function arrowReachesViewer(scrollWidth: number, clientWidth: number): boolean {
        const view = createWorkbookView(workbook, 'notes.xlsx');
        const viewer = document.createElement('div');
        viewer.append(view.element);
        const scroller = view.element.querySelector<HTMLElement>('.workbook-sheet');
        let reached = false;
        viewer.addEventListener('keydown', () => {
            reached = true;
        });
        if (scroller != null) {
            Object.defineProperty(scroller, 'scrollWidth', { value: scrollWidth });
            Object.defineProperty(scroller, 'clientWidth', { value: clientWidth });
        }

        scroller?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        view.dispose();

        return reached;
    }

    it('wraps long text in a column of reading width and keeps short text on one line', () => {
        // Act
        const view = createWorkbookView(workbook, 'notes.xlsx');
        const types = [...view.element.querySelectorAll('tbody td')].map(cell => cell.getAttribute('data-type'));
        view.dispose();

        // Assert
        expect(types).toEqual(['text', 'long']);
    });

    it('lets the arrows scroll a sheet wider than its view, and move to the next file otherwise', () => {
        // Act & Assert
        expect(arrowReachesViewer(1000, 300)).toBe(false);
        expect(arrowReachesViewer(300, 300)).toBe(true);
    });
});

describe('sheetNote', () => {
    const sheet = (shownRows: number, shownColumns: number, rowCount: number, columnCount: number) => ({
        name: 'Data',
        hidden: false,
        firstRow: 0,
        firstColumn: 0,
        rows: Array.from({ length: shownRows }, () => Array.from({ length: shownColumns }, () => undefined)),
        rowCount,
        columnCount,
    });

    // The note in the current language.
    const noteOf = (shown: ReturnType<typeof sheet>): string | undefined => {
        const note = sheetNote(shown);

        return note == null ? undefined : t(note);
    };

    it('says what part of a sheet shows, and nothing when all of it does', () => {
        // Act & Assert
        expect(noteOf(sheet(500, 3, 12_345, 3))).toBe('Showing the first 500 of 12,345 rows.');
        expect(noteOf(sheet(20, 50, 20, 80))).toBe('Showing the first 50 of 80 columns.');
        expect(noteOf(sheet(20, 3, 20, 3))).toBeUndefined();
    });

    it('says it in Greek with Greek numbers', () => {
        // Act
        setLanguage('el');
        const note = noteOf(sheet(500, 50, 12_345, 80));
        setLanguage('en');
        localStorage.clear();

        // Assert
        expect(note).toBe('Εμφανίζονται οι πρώτες 500 από τις 12.345 γραμμές και οι πρώτες 50 από τις 80 στήλες.');
    });
});
