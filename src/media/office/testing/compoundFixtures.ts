import * as XLSX from 'xlsx';

// Small helpers for building Office files in tests: little-endian integers as byte lists, and compound files and
// workbooks written by SheetJS. The only test code that imports SheetJS: it writes the files the readers behind
// CompoundFileCodec and WorkbookParser are tested on, and reads streams back without going through them.

export function u16(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff];
}

export function u32(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

interface WritableEntry {
    content: ArrayLike<number>;
    size: number;
}

const compound = XLSX.CFB as unknown as {
    read(data: Uint8Array, options: { readonly type: 'array' }): unknown;
    find(container: unknown, path: string): WritableEntry | null;
    write(
        container: unknown,
        options: { readonly type: 'array'; readonly fileType: 'cfb' },
    ): ArrayLike<number> | ArrayBuffer;
    readonly utils: {
        cfb_new(): unknown;
        cfb_add(container: unknown, name: string, content: Uint8Array): unknown;
    };
};

// The bytes of a compound file SheetJS wrote, as a plain Uint8Array.
function compoundBytes(container: unknown): Uint8Array<ArrayBuffer> {
    const written = compound.write(container, { type: 'array', fileType: 'cfb' });

    return written instanceof ArrayBuffer ? new Uint8Array(written) : Uint8Array.from(written);
}

export function buildCompoundFile(streams: Readonly<Record<string, Uint8Array>>): Uint8Array<ArrayBuffer> {
    const container = compound.utils.cfb_new();
    for (const [name, content] of Object.entries(streams)) {
        compound.utils.cfb_add(container, name, content);
    }

    return compoundBytes(container);
}

// The content of a top-level stream of a compound file; throws when it has none.
export function streamOf(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
    const entry = compound.find(compound.read(bytes, { type: 'array' }), `/${name}`);
    if (entry?.content == null) {
        throw new Error(`The compound file has no ${name} stream.`);
    }

    return Uint8Array.from(entry.content);
}

export function hasStream(bytes: Uint8Array, name: string): boolean {
    return compound.find(compound.read(bytes, { type: 'array' }), `/${name}`) != null;
}

// The file with each named stream's content replaced; throws for a stream it doesn't hold.
export function replaceStreams(
    bytes: Uint8Array,
    streams: ReadonlyMap<string, Uint8Array>,
): Uint8Array<ArrayBuffer> {
    const container = compound.read(bytes, { type: 'array' });
    for (const [name, content] of streams) {
        const entry = compound.find(container, `/${name}`);
        if (entry == null) {
            throw new Error(`The compound file has no ${name} stream.`);
        }

        entry.content = content;
        entry.size = content.length;
    }

    return compoundBytes(container);
}

// The formats the tests write workbooks in: Excel 2007 and later, its binary form, and Excel 97–2003.
export type WorkbookFormat = 'xlsx' | 'xlsb' | 'biff8';

export interface SheetFixture {
    readonly name: string;
    readonly rows: readonly (readonly unknown[])[];
    readonly hidden?: boolean;
    // The first used cell, such as `C5`, for a sheet that doesn't start at A1.
    readonly origin?: string;
}

// A workbook of the given sheets, in order, as SheetJS writes it in the given format.
export function buildWorkbookFile(
    sheets: readonly SheetFixture[],
    format: WorkbookFormat = 'xlsx',
): Uint8Array<ArrayBuffer> {
    const workbook = XLSX.utils.book_new();
    for (const sheet of sheets) {
        const rows = sheet.rows.map(row => [...row]);
        const worksheet = sheet.origin == null
            ? XLSX.utils.aoa_to_sheet(rows)
            : XLSX.utils.sheet_add_aoa(XLSX.utils.aoa_to_sheet([]), rows, { origin: sheet.origin });
        // Excel's own range starts at the first used cell; SheetJS's writer starts it at A1.
        if (sheet.origin != null) {
            const end = (worksheet['!ref'] ?? sheet.origin).split(':').at(-1) ?? sheet.origin;
            worksheet['!ref'] = `${sheet.origin}:${end}`;
        }

        XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
    }

    if (sheets.some(sheet => sheet.hidden != null)) {
        workbook.Workbook = {
            Sheets: sheets.map(sheet => ({ name: sheet.name, Hidden: sheet.hidden === true ? 1 : 0 })),
        };
    }

    return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: format }) as ArrayBuffer);
}

// The same, from sheet names and their rows.
export function buildWorkbookOf(
    sheets: Readonly<Record<string, readonly (readonly unknown[])[]>>,
    format: WorkbookFormat = 'xlsx',
): Uint8Array<ArrayBuffer> {
    return buildWorkbookFile(Object.entries(sheets).map(([name, rows]) => ({ name, rows })), format);
}
