// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildPdf } from '../../../scripts/checks/pdfFixtures.mjs';
import { t } from '../localization/translations.js';
import { DocumentError } from './documentTypes.js';
import type { PasswordReason } from './passwordPrompt.js';
import { PDF_UNREADABLE_TEXT } from './pdfEngine.js';
import type { PdfEngine } from './pdfEngine.js';
import { createPdfJsEngineAsync, pdfAssetsFolder } from './pdfJsEngine.js';

// The pdf.js engine, reading small real PDFs in the test's own thread: a plain one and one protected with a
// password.

async function createEngineAsync(): Promise<PdfEngine> {
    return createPdfJsEngineAsync();
}

// Answers the password prompt from a list, and keeps the reasons it was asked for.
function scriptedPasswords(answers: ReadonlyArray<string | undefined>): {
    readonly reasons: PasswordReason[];
    askPasswordAsync(reason: PasswordReason): Promise<string | undefined>;
} {
    const reasons: PasswordReason[] = [];

    return {
        reasons,
        askPasswordAsync: async reason => {
            reasons.push(reason);

            return answers[reasons.length - 1];
        },
    };
}

async function failureOfAsync(opening: Promise<unknown>): Promise<unknown> {
    try {
        await opening;

        return 'opened';
    } catch (error) {
        return error instanceof DocumentError ? [error.failure, error.message] : error;
    }
}

describe('the pdf.js engine', () => {
    it('opens a PDF and gives its pages with their size in points', async () => {
        // Arrange
        const engine = await createEngineAsync();
        const passwords = scriptedPasswords([]);

        // Act
        const pdf = await engine.openAsync(buildPdf({ pages: 2 }), passwords);
        const page = await pdf.getPageAsync(2);
        await pdf.closeAsync();

        // Assert
        expect(pdf.pageCount).toBe(2);
        expect([page.number, page.width, page.height]).toEqual([2, 612, 792]);
        expect(passwords.reasons).toEqual([]);
    });

    it('asks for the password of a protected PDF, again after a wrong one, and opens with the right one', async () => {
        // Arrange
        const engine = await createEngineAsync();
        const passwords = scriptedPasswords(['wrong', 'also wrong', 'secret']);

        // Act
        const pdf = await engine.openAsync(buildPdf({ password: 'secret' }), passwords);
        const page = await pdf.getPageAsync(1);
        await pdf.closeAsync();

        // Assert
        expect(passwords.reasons).toEqual(['needed', 'incorrect', 'incorrect']);
        expect(pdf.pageCount).toBe(1);
        expect(page.width).toBe(612);
    });

    it('keeps a protected PDF closed when the password is not given', async () => {
        // Arrange
        const engine = await createEngineAsync();
        const passwords = scriptedPasswords([undefined]);

        // Act
        const failure = await failureOfAsync(engine.openAsync(buildPdf({ password: 'secret' }), passwords));

        // Assert
        expect(failure).toEqual(['password-cancelled', 'The PDF needs its password to open.']);
        expect(passwords.reasons).toEqual(['needed']);
    });

    it('says a file that is no PDF can’t be shown', async () => {
        // Arrange
        const engine = await createEngineAsync();
        const notPdf = new TextEncoder().encode('just some words, not a PDF at all');

        // Act
        const failure = await failureOfAsync(engine.openAsync(notPdf, scriptedPasswords([])));

        // Assert
        expect(failure).toEqual(['unreadable', t(PDF_UNREADABLE_TEXT)]);
    });

    it('stops opening when the viewer moves on', async () => {
        // Arrange
        const engine = await createEngineAsync();
        const controller = new AbortController();
        let ask: ((reason: PasswordReason) => void) | undefined;
        const asked = new Promise<PasswordReason>(resolve => {
            ask = resolve;
        });
        const opening = engine.openAsync(buildPdf({ password: 'secret' }), {
            signal: controller.signal,
            askPasswordAsync: reason => {
                ask?.(reason);

                return new Promise(() => undefined);
            },
        });

        // Act
        await asked;
        controller.abort();

        // Assert
        await expect(opening).rejects.toThrow();
    });

    it('keeps pdf.js’s files in a folder named after its version', () => {
        // Act & Assert
        expect(pdfAssetsFolder('6.5.438')).toBe('pdfjs-6.5.438/');
    });
});
