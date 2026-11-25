import type { DocxConverter, DocxConvertOptions } from './docxConverter.js';

// DocxConverter on mammoth, the only module that imports it. Mammoth loads in a chunk of its own the first time a
// Word document opens.

// The part of mammoth used here. Its own typings name Node's Buffer, which this project doesn't load.
interface MammothImage {
    readonly contentType: string;
    readAsBase64String(): Promise<string>;
}

interface MammothImageConverter {
    readonly __mammothBrand: 'ImageConverter';
}

interface MammothOptions {
    readonly styleMap: readonly string[];
    readonly idPrefix: string;
    readonly externalFileAccess: false;
    readonly convertImage: MammothImageConverter;
}

interface MammothInput {
    readonly arrayBuffer: ArrayBuffer;
    readonly buffer?: unknown;
}

interface Mammoth {
    convertToHtml(input: MammothInput, options: MammothOptions): Promise<{ readonly value: string }>;
    readonly images: {
        imgElement(convert: (image: MammothImage) => Promise<Record<string, string>>): MammothImageConverter;
    };
}

// Word's built-in styles that mammoth leaves as plain paragraphs, mapped to the elements the page styles.
const DOCX_STYLE_MAP: readonly string[] = Object.freeze([
    'p[style-name=\'Title\'] => h1.document-title:fresh',
    'p.Title => h1.document-title:fresh',
    'p[style-name=\'Subtitle\'] => p.document-subtitle:fresh',
    'p.Subtitle => p.document-subtitle:fresh',
    'p[style-name=\'Quote\'] => blockquote > p:fresh',
    'p.Quote => blockquote > p:fresh',
    'p[style-name=\'Intense Quote\'] => blockquote.document-quote-intense > p:fresh',
    'p.IntenseQuote => blockquote.document-quote-intense > p:fresh',
    'p[style-name=\'Caption\'] => p.document-caption:fresh',
    'p.Caption => p.document-caption:fresh',
    'p[style-name=\'heading 7\'] => h6:fresh',
    'p[style-name=\'heading 8\'] => h6:fresh',
    'p[style-name=\'heading 9\'] => h6:fresh',
    'p[style-name=\'Heading 7\'] => h6:fresh',
    'p[style-name=\'Heading 8\'] => h6:fresh',
    'p[style-name=\'Heading 9\'] => h6:fresh',
    'r[style-name=\'Emphasis\'] => em',
    'r[style-name=\'Intense Emphasis\'] => em',
    'br[type=\'page\'] => hr.document-page-break',
    'u => u',
]);

// Mammoth's browser build reads `{ arrayBuffer }`, its Node entry `{ buffer }`; giving both serves the app and
// the tests, which run under Node.
function mammothInput(bytes: Uint8Array): MammothInput {
    const arrayBuffer = bytes.slice().buffer;
    const nodeBuffer = (globalThis as { Buffer?: { from(data: ArrayBuffer): unknown } }).Buffer;

    return nodeBuffer == null ? { arrayBuffer } : { arrayBuffer, buffer: nodeBuffer.from(arrayBuffer) };
}

let mammothPromise: Promise<Mammoth> | undefined;

// A failed load is tried again on the next open.
async function loadMammothAsync(): Promise<Mammoth> {
    mammothPromise ??= import('mammoth').then(module => {
        const loaded = module as unknown as { readonly default?: Mammoth } & Mammoth;

        return loaded.default ?? loaded;
    });
    try {
        return await mammothPromise;
    } catch (error) {
        mammothPromise = undefined;

        throw error;
    }
}

export const mammothDocxConverter: DocxConverter = Object.freeze({
    convertToHtmlAsync: async (bytes: Uint8Array, options: DocxConvertOptions) => {
        const mammoth = await loadMammothAsync();
        const convertImage = mammoth.images.imgElement(async image => ({
            src: `data:${image.contentType};base64,${await image.readAsBase64String()}`,
        }));
        const result = await mammoth.convertToHtml(mammothInput(bytes), {
            styleMap: DOCX_STYLE_MAP,
            idPrefix: options.idPrefix,
            externalFileAccess: false,
            convertImage,
        });

        return result.value;
    },
});
