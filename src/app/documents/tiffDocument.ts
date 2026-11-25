import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { DocumentError, tooLarge } from './documentTypes.js';
import type { DocumentRenderer } from './documentTypes.js';

// A TIFF picture in a browser that doesn't decode TIFF itself: its first page, decoded and drawn on a canvas.
// The decoder (media/tiffDecoder.ts) loads with its library the first time a TIFF opens.

// The whole file is read into memory before decoding.
export const MAX_TIFF_BYTES = 64 * 1024 * 1024;

export const TIFF_UNREADABLE_TEXT: Translation = Object.freeze({ key: 'documents.tiff.unreadable' });

// "Showing the first of 4 pages.", for a file of more than one.
export function pagesNote(pageCount: number): Translation {
    return { key: 'documents.tiff.firstPage', params: { count: pageCount } };
}

export const tiffRenderer: DocumentRenderer = {
    maxBytes: MAX_TIFF_BYTES,
    renderAsync: async request => {
        const { decodeTiff, TiffError } = await import('../../media/tiffDecoder.js');
        const bytes = new Uint8Array(await request.file.arrayBuffer());
        try {
            const decoded = decodeTiff(bytes);
            const canvas = h('canvas', {
                class: 'viewer-image tiff-document',
                attrs: { 'width': decoded.width, 'height': decoded.height, 'role': 'img', 'aria-label': request.name },
            });
            const pixels = new ImageData(decoded.width, decoded.height);
            pixels.data.set(decoded.pixels);
            canvas.getContext('2d')?.putImageData(pixels, 0, 0);

            return {
                element: canvas,
                ...(decoded.pageCount > 1 ? { note: pagesNote(decoded.pageCount) } : {}),
                dispose: () => {
                    // A canvas of no size holds no pixels.
                    canvas.width = 0;
                    canvas.height = 0;
                },
            };
        } catch (error) {
            if (error instanceof TiffError) {
                throw error.failure === 'too-large'
                    ? tooLarge()
                    : new DocumentError('unreadable', TIFF_UNREADABLE_TEXT);
            }

            throw error;
        }
    },
};
