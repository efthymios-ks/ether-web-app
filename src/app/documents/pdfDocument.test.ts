import { describe, expect, it } from 'vitest';
import { buildPdf } from '../../../scripts/checks/pdfFixtures.mjs';
import { t } from '../localization/translations.js';
import { createDocumentStage } from './documentStage.js';
import type { DocumentStage } from './documentStage.js';
import {
    createPdfRenderer,
    createPdfViewAsync,
    MAX_PDF_BYTES,
    PAGE_FAILED_TEXT,
    pixelsPerPoint,
} from './pdfDocument.js';
import type { PageWatcher, PdfViewEnvironment } from './pdfDocument.js';
import type { PdfDocument, PdfEngine, PdfPage } from './pdfEngine.js';
import { createPdfJsEngineAsync } from './pdfJsEngine.js';

// The PDF view: pages one under the other, each drawn only while it is near the screen. The browser's observers
// are stood in for, so a test says which pages come near; the engine is the pdf.js one, reading small real PDFs.

interface FakeEnvironment extends PdfViewEnvironment {
    // Says a page came near the screen, or left it.
    move(pageNumber: number, isNear: boolean): void;
    readonly isStopped: () => boolean;
}

function createFakeEnvironment(): FakeEnvironment {
    const pages: HTMLElement[] = [];
    let onChange: ((page: HTMLElement, isNear: boolean) => void) | undefined;
    let stopped = false;

    return {
        watchPages: (_, handler): PageWatcher => {
            onChange = handler;

            return {
                watch: page => pages.push(page),
                stop: () => {
                    stopped = true;
                },
            };
        },
        watchWidth: () => () => undefined,
        pixelRatio: () => 2,
        move: (pageNumber, isNear) => {
            const page = pages[pageNumber - 1];
            if (page != null) {
                onChange?.(page, isNear);
            }
        },
        isStopped: () => stopped,
    };
}

interface FakePdf extends PdfDocument {
    readonly drawn: number[];
    readonly released: number[];
    isClosed: boolean;
}

// A PDF of Letter-size pages whose drawing is recorded; `failing` pages fail to draw.
function createFakePdf(pageCount: number, failing: readonly number[] = []): FakePdf {
    const pdf: FakePdf = {
        pageCount,
        drawn: [],
        released: [],
        isClosed: false,
        getPageAsync: async number => {
            const page: PdfPage = {
                number,
                width: 612,
                height: 792,
                draw: (canvas, scale) => {
                    canvas.width = Math.floor(612 * scale);
                    canvas.height = Math.floor(792 * scale);
                    pdf.drawn.push(number);

                    return {
                        promise: failing.includes(number)
                            ? Promise.reject(new Error('broken page'))
                            : Promise.resolve(),
                        cancel: () => undefined,
                    };
                },
                release: () => pdf.released.push(number),
            };

            return page;
        },
        closeAsync: async () => {
            pdf.isClosed = true;
        },
    };

    return pdf;
}

async function settleAsync(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) {
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

function pageStates(view: HTMLElement): string[] {
    return [...view.querySelectorAll<HTMLElement>('.pdf-page')].map(page => page.dataset.state ?? '');
}

describe('the PDF view', () => {
    it('lays out every page, and draws only those near the screen', async () => {
        // Arrange
        const pdf = createFakePdf(5);
        const environment = createFakeEnvironment();

        // Act
        const view = await createPdfViewAsync(pdf, 'report.pdf', environment);
        environment.move(1, true);
        environment.move(2, true);
        await settleAsync();

        // Assert
        expect(view.element.querySelectorAll('.pdf-page')).toHaveLength(5);
        expect(pageStates(view.element)).toEqual(['drawn', 'drawn', 'blank', 'blank', 'blank']);
        expect(pdf.drawn).toEqual([1, 2]);
        expect(view.element.querySelector('.pdf-page')?.getAttribute('aria-label')).toBe('Page 1 of 5');
        expect(view.element.getAttribute('aria-label')).toBe('Pages of report.pdf');
    });

    it('empties a page’s canvas once it scrolls away, and draws it again when it comes back', async () => {
        // Arrange
        const pdf = createFakePdf(3);
        const environment = createFakeEnvironment();
        const view = await createPdfViewAsync(pdf, 'report.pdf', environment);
        environment.move(1, true);
        await settleAsync();
        const canvas = view.element.querySelector('canvas');
        const drawnWidth = canvas?.width;

        // Act
        environment.move(1, false);
        await settleAsync();
        const emptiedWidth = canvas?.width;
        environment.move(1, true);
        await settleAsync();

        // Assert
        expect(drawnWidth).toBeGreaterThan(0);
        expect(emptiedWidth).toBe(0);
        expect(pdf.released).toEqual([1]);
        expect(pdf.drawn).toEqual([1, 1]);
        expect(pageStates(view.element)[0]).toBe('drawn');
    });

    it('says a page that can’t be drawn can’t, and draws the others', async () => {
        // Arrange
        const pdf = createFakePdf(2, [1]);
        const environment = createFakeEnvironment();
        const view = await createPdfViewAsync(pdf, 'report.pdf', environment);

        // Act
        environment.move(1, true);
        environment.move(2, true);
        await settleAsync();

        // Assert
        expect(pageStates(view.element)).toEqual(['failed', 'drawn']);
        expect(view.element.querySelector('.pdf-page-message')?.textContent).toBe(t(PAGE_FAILED_TEXT));
    });

    it('closes the document and stops watching when disposed', async () => {
        // Arrange
        const pdf = createFakePdf(2);
        const environment = createFakeEnvironment();
        const view = await createPdfViewAsync(pdf, 'report.pdf', environment);
        environment.move(1, true);
        await settleAsync();

        // Act
        view.dispose();
        environment.move(2, true);
        await settleAsync();

        // Assert
        expect(pdf.isClosed).toBe(true);
        expect(environment.isStopped()).toBe(true);
        expect(pdf.drawn).toEqual([1]);
        expect(view.element.querySelector('canvas')?.width).toBe(0);
    });

    it('draws sharp on a phone, but never a canvas past its pixel limit', () => {
        // Arrange
        const letter = { width: 612, height: 792 };
        const poster = { width: 6000, height: 8000 };

        // Act
        const phone = pixelsPerPoint(letter, 360, 3);
        const tooSharp = pixelsPerPoint(letter, 360, 5);
        const huge = pixelsPerPoint(poster, 1200, 2);

        // Assert
        expect(phone).toBeCloseTo((360 * 3) / 612);
        expect(tooSharp).toBeCloseTo(phone);
        expect(poster.width * huge * poster.height * huge).toBeLessThanOrEqual(8_000_001);
    });
});

describe('the PDF renderer in the viewer’s stage', () => {
    // The pdf.js engine in this test's own thread, reading the fixtures; the stage shows what the renderer opened.
    async function loadEngineAsync(): Promise<PdfEngine> {
        return createPdfJsEngineAsync();
    }

    function openStage(file: Blob, name: string): DocumentStage {
        const environment = createFakeEnvironment();
        const renderer = createPdfRenderer(loadEngineAsync, environment);
        const stage = createDocumentStage({
            kind: 'pdf',
            file,
            name,
            createFallback: text => Object.assign(document.createElement('p'), { textContent: text }),
            renderers: {
                text: async () => renderer,
                markdown: async () => renderer,
                html: async () => renderer,
                pdf: async () => renderer,
                tiff: async () => renderer,
                word: async () => renderer,
                workbook: async () => renderer,
            },
        });
        document.body.append(stage.element);

        return stage;
    }

    async function waitForAsync(isReady: () => boolean): Promise<void> {
        for (let turn = 0; turn < 200 && !isReady(); turn++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }

    it('opens a small real PDF with its pages', async () => {
        // Arrange
        const file = new Blob([buildPdf({ pages: 3 })], { type: 'application/pdf' });

        // Act
        const stage = openStage(file, 'hello.pdf');
        await waitForAsync(() => stage.element.dataset.state === 'shown');
        const pages = stage.element.querySelectorAll('.pdf-page').length;
        stage.dispose();

        // Assert
        expect(pages).toBe(3);
    });

    it('opens a protected PDF after a wrong password and then the right one', async () => {
        // Arrange
        const file = new Blob([buildPdf({ password: 'secret' })], { type: 'application/pdf' });
        const stage = openStage(file, 'locked.pdf');
        const submit = (password: string): void => {
            const input = stage.element.querySelector<HTMLInputElement>('.password-prompt-input');
            if (input != null) {
                input.value = password;
            }

            stage.element.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
        };
        await waitForAsync(() => stage.element.dataset.state === 'password');

        // Act
        submit('wrong');
        await waitForAsync(() => stage.element.querySelector('[data-reason="incorrect"]') != null);
        const retry = stage.element.querySelector('.password-prompt-message')?.textContent;
        submit('secret');
        await waitForAsync(() => stage.element.dataset.state === 'shown');
        const pages = stage.element.querySelectorAll('.pdf-page').length;
        stage.dispose();

        // Assert
        expect(retry).toBe('That password is incorrect. Try again.');
        expect(pages).toBe(1);
    });

    it('stays closed after Cancel', async () => {
        // Arrange
        const stage = openStage(new Blob([buildPdf({ password: 'secret' })]), 'locked.pdf');
        await waitForAsync(() => stage.element.dataset.state === 'password');

        // Act
        stage.element.querySelector<HTMLButtonElement>('[data-action="password-cancel"]')?.click();
        await waitForAsync(() => stage.element.dataset.state === 'closed');
        stage.dispose();

        // Assert
        expect(stage.element.textContent).toContain('It stays closed until its password is entered.');
    });

    it('refuses a PDF larger than this device opens', () => {
        // Act & Assert
        expect(createPdfRenderer(loadEngineAsync).maxBytes).toBe(MAX_PDF_BYTES);
        expect(MAX_PDF_BYTES).toBe(50 * 1024 * 1024);
    });
});
