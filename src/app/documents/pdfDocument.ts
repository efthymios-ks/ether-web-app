import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import type { DocumentRenderer, DocumentView } from './documentTypes.js';
import type { PdfDocument, PdfDrawing, PdfEngine, PdfPage } from './pdfEngine.js';
import { loadPdfJsEngineAsync } from './pdfJsEngine.js';

// A PDF, just opened: its pages one under the other at the width of the stage. A page is drawn on a canvas only
// while it is on screen or near it, one page at a time, and its canvas is emptied once it scrolls away, so a long
// document costs no more memory than a short one.

// The whole file goes to the PDF engine in memory, so a larger PDF is not opened on any device.
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

// A phone's three device pixels per CSS pixel keep text sharp; beyond that only memory grows.
const MAX_PIXEL_RATIO = 3;
// One page's canvas: 8 megapixels is 32 MB of pixels.
const MAX_CANVAS_PIXELS = 8_000_000;
// How far off screen a page is drawn ahead and kept, as a share of the stage's height.
const NEARBY_MARGIN = '100% 0px';
// A change of the stage's width draws the pages on screen again once it has settled.
const RESIZE_SETTLE_MS = 200;
const RESIZE_TOLERANCE = 0.1;

export const PAGE_FAILED_TEXT: Translation = Object.freeze({ key: 'documents.pdf.pageFailed' });

// What the view needs of the browser, so tests can stand in for it.
export interface PdfViewEnvironment {
    // Calls back whenever a watched page comes near the visible part of `root`, or leaves.
    watchPages(root: HTMLElement, onChange: (page: HTMLElement, isNear: boolean) => void): PageWatcher;
    watchWidth(root: HTMLElement, onChange: () => void): () => void;
    pixelRatio(): number;
}

export interface PageWatcher {
    watch(page: HTMLElement): void;
    stop(): void;
}

const BROWSER_ENVIRONMENT: PdfViewEnvironment = Object.freeze({
    watchPages: (root: HTMLElement, onChange: (page: HTMLElement, isNear: boolean) => void): PageWatcher => {
        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                onChange(entry.target as HTMLElement, entry.isIntersecting);
            }
        }, { root, rootMargin: NEARBY_MARGIN });

        return { watch: page => observer.observe(page), stop: () => observer.disconnect() };
    },
    watchWidth: (root: HTMLElement, onChange: () => void): (() => void) => {
        const observer = new ResizeObserver(onChange);
        observer.observe(root);

        return () => observer.disconnect();
    },
    pixelRatio: () => globalThis.devicePixelRatio || 1,
});

interface PageSize {
    readonly width: number;
    readonly height: number;
}

// Device pixels per PDF point for a page shown `cssWidth` CSS pixels wide, held under the canvas limit.
export function pixelsPerPoint(page: PageSize, cssWidth: number, pixelRatio: number): number {
    const wanted = (cssWidth * Math.min(Math.max(pixelRatio, 1), MAX_PIXEL_RATIO)) / page.width;
    const largest = Math.sqrt(MAX_CANVAS_PIXELS / (page.width * page.height));

    return Math.min(wanted, largest);
}

interface PageBox {
    readonly number: number;
    readonly element: HTMLElement;
    readonly canvas: HTMLCanvasElement;
    isNear: boolean;
    // The width, in CSS pixels, the canvas was drawn for; undefined while it holds no drawing.
    drawnWidth: number | undefined;
    drawing: PdfDrawing | undefined;
}

export async function createPdfViewAsync(
    pdf: PdfDocument,
    name: string,
    environment: PdfViewEnvironment = BROWSER_ENVIRONMENT,
): Promise<DocumentView> {
    const element = h('div', {
        class: 'pdf-document',
        translatedAttrs: { 'aria-label': { key: 'documents.pdf.pages', params: { name } } },
        attrs: { tabindex: 0, role: 'region' },
    });
    const pages = new Map<number, Promise<PdfPage>>();
    const boxes = new Map<HTMLElement, PageBox>();
    let queue: Promise<void> = Promise.resolve();
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let isDisposed = false;

    const getPageAsync = (number: number): Promise<PdfPage> => {
        let page = pages.get(number);
        if (page == null) {
            page = pdf.getPageAsync(number);
            pages.set(number, page);
        }

        return page;
    };

    const setShape = (box: PageBox, page: PageSize): void => {
        box.element.style.aspectRatio = `${page.width} / ${page.height}`;
    };

    const empty = (box: PageBox): void => {
        box.drawing?.cancel();
        box.drawing = undefined;
        box.drawnWidth = undefined;
        // A canvas of no size holds no pixels.
        box.canvas.width = 0;
        box.canvas.height = 0;
        if (box.element.dataset.state !== 'failed') {
            box.element.dataset.state = 'blank';
        }
    };

    const drawAsync = async (box: PageBox): Promise<void> => {
        if (isDisposed || !box.isNear || box.drawnWidth != null) {
            return;
        }

        try {
            const page = await getPageAsync(box.number);
            setShape(box, page);
            const width = box.element.clientWidth || element.clientWidth || page.width;
            if (isDisposed || !box.isNear) {
                return;
            }

            box.element.dataset.state = 'drawing';
            box.element.replaceChildren(box.canvas);
            const drawing = page.draw(box.canvas, pixelsPerPoint(page, width, environment.pixelRatio()));
            box.drawing = drawing;
            await drawing.promise;
            if (box.drawing !== drawing) {
                return;
            }

            box.drawing = undefined;
            box.drawnWidth = width;
            box.element.dataset.state = 'drawn';
        } catch {
            if (isDisposed) {
                return;
            }

            empty(box);
            box.element.dataset.state = 'failed';
            box.element.replaceChildren(h('p', { class: 'pdf-page-message', translation: PAGE_FAILED_TEXT }));
        }
    };

    // One page at a time, in the order they came near.
    const schedule = (box: PageBox): void => {
        queue = queue.then(() => drawAsync(box));
    };

    const watcher = environment.watchPages(element, (target, isNear) => {
        const box = boxes.get(target);
        if (box == null || isDisposed) {
            return;
        }

        box.isNear = isNear;
        if (isNear) {
            schedule(box);

            return;
        }

        empty(box);
        void pages.get(box.number)?.then(page => page.release()).catch(() => undefined);
    });

    const redrawResized = (): void => {
        for (const box of boxes.values()) {
            const width = box.element.clientWidth;
            const isStale = box.drawnWidth != null
                && Math.abs(width - box.drawnWidth) > box.drawnWidth * RESIZE_TOLERANCE;
            if (box.isNear && isStale) {
                box.drawnWidth = undefined;
                schedule(box);
            }
        }
    };
    const stopWatchingWidth = environment.watchWidth(element, () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(redrawResized, RESIZE_SETTLE_MS);
    });

    // Every page starts with the first page's shape, and takes its own when it is first drawn.
    const firstPage = await getPageAsync(1);
    for (let number = 1; number <= pdf.pageCount; number++) {
        const canvas = h('canvas', { class: 'pdf-page-canvas' });
        const box: PageBox = {
            number,
            canvas,
            element: h('div', {
                class: 'pdf-page',
                dataset: { page: String(number), state: 'blank' },
                translatedAttrs: {
                    'aria-label': { key: 'documents.pdf.page', params: { page: number, total: pdf.pageCount } },
                },
                attrs: { role: 'img' },
                children: [canvas],
            }),
            isNear: false,
            drawnWidth: undefined,
            drawing: undefined,
        };
        setShape(box, firstPage);
        boxes.set(box.element, box);
        element.append(box.element);
        watcher.watch(box.element);
    }

    return {
        element,
        dispose: () => {
            if (isDisposed) {
                return;
            }

            isDisposed = true;
            clearTimeout(resizeTimer);
            watcher.stop();
            stopWatchingWidth();
            for (const box of boxes.values()) {
                empty(box);
            }

            void pdf.closeAsync().catch(() => undefined);
        },
    };
}

export function createPdfRenderer(
    loadEngineAsync: () => Promise<PdfEngine>,
    environment: PdfViewEnvironment = BROWSER_ENVIRONMENT,
): DocumentRenderer {
    return {
        maxBytes: MAX_PDF_BYTES,
        renderAsync: async request => {
            const engine = await loadEngineAsync();
            const data = new Uint8Array(await request.file.arrayBuffer());
            const pdf = await engine.openAsync(data, {
                askPasswordAsync: request.askPasswordAsync,
                signal: request.signal,
            });
            try {
                return await createPdfViewAsync(pdf, request.name, environment);
            } catch (error) {
                void pdf.closeAsync().catch(() => undefined);

                throw error;
            }
        },
    };
}

export const pdfRenderer: DocumentRenderer = createPdfRenderer(loadPdfJsEngineAsync);
