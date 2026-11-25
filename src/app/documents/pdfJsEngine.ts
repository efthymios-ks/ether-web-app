import type { PDFPageProxy } from 'pdfjs-dist';
import { DocumentError } from './documentTypes.js';
import { PDF_PASSWORD_CANCELLED_TEXT, PDF_UNREADABLE_TEXT } from './pdfEngine.js';
import type { PdfEngine, PdfPage } from './pdfEngine.js';

// PdfEngine on pdf.js, the only module that imports it. pdf.js runs no script of a PDF (its scripting sandbox is
// not shipped), fetches nothing but its own files from Ether's origin, compiles nothing with eval, and uses no
// WebAssembly, which the page's Content Security Policy would refuse.

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

// Where pdf.js finds its own files; the build copies them beside the scripts (scripts/build.mjs).
export interface PdfJsLocations {
    readonly workerUrl?: string;
    // Symbol and ZapfDingbats, the two standard fonts pdf.js never takes from the system. With a trailing slash.
    readonly standardFontsUrl?: string;
    // The JavaScript decoders of JBIG2 and JPEG 2000 pictures, common in scans. With a trailing slash.
    readonly imageDecodersUrl?: string;
}

// The folder of pdf.js's files beside the script that loads it, named after pdf.js's version, so an update of the
// library never meets a cached worker of another version.
export function pdfAssetsFolder(version: string): string {
    return `pdfjs-${version}/`;
}

// The legacy build carries what pdf.js needs of newer JavaScript, so it runs on Safari 17 as well. It loads in a
// chunk of its own, the first time a PDF opens.
async function importPdfJsAsync(): Promise<PdfJs> {
    return import('pdfjs-dist/legacy/build/pdf.mjs');
}

let enginePromise: Promise<PdfEngine> | undefined;

// The engine the page uses, loaded the first time a PDF opens, never at start-up, with pdf.js's worker and files
// from beside the script. A failed load is tried again on the next open.
export async function loadPdfJsEngineAsync(): Promise<PdfEngine> {
    enginePromise ??= loadBrowserEngineAsync();
    try {
        return await enginePromise;
    } catch (error) {
        enginePromise = undefined;

        throw error;
    }
}

async function loadBrowserEngineAsync(): Promise<PdfEngine> {
    const pdfjs = await importPdfJsAsync();
    const folder = new URL(pdfAssetsFolder(pdfjs.version), import.meta.url);

    return createEngine(pdfjs, {
        workerUrl: new URL('pdf.worker.min.js', folder).href,
        standardFontsUrl: new URL('standard_fonts/', folder).href,
        imageDecodersUrl: new URL('wasm/', folder).href,
    });
}

// An engine on its own copy of pdf.js's files; without a worker URL, pdf.js reads in the calling thread, as the
// tests run it under Node.
export async function createPdfJsEngineAsync(locations: PdfJsLocations = {}): Promise<PdfEngine> {
    return createEngine(await importPdfJsAsync(), locations);
}

function toPdfPage(pdfjs: PdfJs, page: PDFPageProxy): PdfPage {
    const size = page.getViewport({ scale: 1 });

    return {
        number: page.pageNumber,
        width: size.width,
        height: size.height,
        draw: (canvas, pixelsPerPoint) => {
            const viewport = page.getViewport({ scale: pixelsPerPoint });
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const task = page.render({ canvas, viewport });
            const promise = task.promise.catch((error: unknown) => {
                // A drawing stopped on purpose is no failure.
                if (!(error instanceof pdfjs.RenderingCancelledException)) {
                    throw error;
                }
            });

            return { promise, cancel: () => task.cancel() };
        },
        release: () => {
            page.cleanup();
        },
    };
}

function createEngine(pdfjs: PdfJs, locations: PdfJsLocations): PdfEngine {
    if (locations.workerUrl != null) {
        pdfjs.GlobalWorkerOptions.workerSrc = locations.workerUrl;
    }

    return {
        openAsync: async (data, options) => {
            let isCancelled = false;
            // Every document gets a worker of its own, which ends with it, so a closed PDF leaves nothing behind.
            const task = pdfjs.getDocument({
                data,
                ...(locations.standardFontsUrl == null ? {} : { standardFontDataUrl: locations.standardFontsUrl }),
                ...(locations.imageDecodersUrl == null ? {} : { wasmUrl: locations.imageDecodersUrl }),
                useWasm: false,
                enableXfa: false,
                stopAtErrors: false,
                disableWorkerRendering: true,
                verbosity: pdfjs.VerbosityLevel.ERRORS,
            });
            const stop = (): void => {
                void task.destroy();
            };
            const answerAsync = async (update: (password: string) => void, reason: number): Promise<void> => {
                const isIncorrect = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
                const password = await options.askPasswordAsync(isIncorrect ? 'incorrect' : 'needed');
                if (password == null) {
                    isCancelled = true;
                    stop();

                    return;
                }

                update(password);
            };
            task.onPassword = (update: (password: string) => void, reason: number) => {
                void answerAsync(update, reason);
            };
            options.signal?.addEventListener('abort', stop, { once: true });

            try {
                const document = await task.promise;

                return {
                    pageCount: document.numPages,
                    getPageAsync: async number => toPdfPage(pdfjs, await document.getPage(number)),
                    closeAsync: () => task.destroy(),
                };
            } catch (error) {
                if (isCancelled) {
                    throw new DocumentError('password-cancelled', PDF_PASSWORD_CANCELLED_TEXT);
                }

                if (error instanceof pdfjs.InvalidPDFException) {
                    throw new DocumentError('unreadable', PDF_UNREADABLE_TEXT);
                }

                throw error;
            } finally {
                options.signal?.removeEventListener('abort', stop);
            }
        },
    };
}
