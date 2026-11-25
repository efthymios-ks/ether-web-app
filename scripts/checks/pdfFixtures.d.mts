export interface PdfFixtureOptions {
    // How many pages; 1 by default.
    readonly pages?: number;
    // Protects the PDF: it opens only with this password.
    readonly password?: string;
    // The owner password; the same as `password` by default.
    readonly ownerPassword?: string;
}

export function buildPdf(options?: PdfFixtureOptions): Uint8Array<ArrayBuffer>;
