import type { Translation } from '../localization/translationTypes.js';
import type { PasswordPrompt } from './passwordPrompt.js';

// What the PDF view needs of a PDF library, so the library can be replaced and tests can stand in for it.
// pdfJsEngine.ts is the one in use. Received files are untrusted, so an engine only parses and draws: it runs no
// script of a PDF, fetches nothing from the network and needs nothing the page's Content Security Policy refuses.

export const PDF_UNREADABLE_TEXT: Translation = Object.freeze({ key: 'documents.pdf.unreadable' });
export const PDF_PASSWORD_CANCELLED_TEXT: Translation = Object.freeze({ key: 'documents.pdf.passwordCancelled' });

export interface PdfDrawing {
    readonly promise: Promise<void>;
    cancel(): void;
}

export interface PdfPage {
    readonly number: number;
    // The page's size in PDF points, as it shows (rotated pages included).
    readonly width: number;
    readonly height: number;
    // Sizes the canvas for `pixelsPerPoint` device pixels per PDF point and draws the page on it.
    draw(canvas: HTMLCanvasElement, pixelsPerPoint: number): PdfDrawing;
    // Frees what drawing the page built up; the page can be drawn again.
    release(): void;
}

export interface PdfDocument {
    readonly pageCount: number;
    getPageAsync(number: number): Promise<PdfPage>;
    // Frees the document's memory and whatever worker read it.
    closeAsync(): Promise<void>;
}

export interface PdfOpenOptions {
    // Asked when the PDF is protected, and again after a wrong password; undefined keeps it closed.
    readonly askPasswordAsync: PasswordPrompt;
    readonly signal?: AbortSignal;
}

export interface PdfEngine {
    // Throws a DocumentError: 'unreadable' with PDF_UNREADABLE_TEXT for bytes that are no PDF, and
    // 'password-cancelled' with PDF_PASSWORD_CANCELLED_TEXT when the password is not given.
    openAsync(data: Uint8Array, options: PdfOpenOptions): Promise<PdfDocument>;
}
