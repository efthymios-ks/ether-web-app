import { describe, expect, it } from 'vitest';
import { t, toDisplayString } from '../localization/translations.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRequest } from './documentTypes.js';
import {
    cutNote,
    EMPTY_TEXT,
    NOT_TEXT_TEXT,
    splitIntoBlocks,
    TEXT_PREVIEW_BYTES,
    textRenderer,
} from './textDocument.js';

function request(file: Blob, name = 'notes.txt'): DocumentRequest {
    return {
        file,
        name,
        signal: new AbortController().signal,
        askPasswordAsync: async () => undefined,
    };
}

// A 1253-encoded line of Greek, as older Windows programs saved subtitles.
const GREEK_1253 = Uint8Array.of(0xca, 0xe1, 0xeb, 0xe7, 0xec, 0xdd, 0xf1, 0xe1, 0x20, 0xea, 0xfc, 0xf3, 0xec, 0xe5);

describe('the text renderer', () => {
    it('shows the text with textContent, line breaks made plain', async () => {
        // Act
        const view = await textRenderer.renderAsync(request(new Blob(['first line\r\nsecond <b>line</b>\rthird'])));

        // Assert
        expect(view.element.textContent).toBe('first line\nsecond <b>line</b>\nthird');
        expect(view.element.querySelector('b')).toBeNull();
        expect(view.element.getAttribute('tabindex')).toBe('0');
        expect(view.note).toBeUndefined();
    });

    it('reads legacy Greek text', async () => {
        // Act
        const view = await textRenderer.renderAsync(request(new Blob([GREEK_1253]), 'film.srt'));

        // Assert
        expect(view.element.textContent).toBe('Καλημέρα κόσμε');
    });

    it('reads only the first part of a large file and says so', async () => {
        // Arrange
        const line = 'αβγ δεζ ηθι\n';
        const file = new Blob([line.repeat(Math.ceil((TEXT_PREVIEW_BYTES * 1.5) / line.length))]);

        // Act
        const view = await textRenderer.renderAsync(request(file));

        // Assert
        const note = view.note == null ? undefined : toDisplayString(view.note);
        expect(note).toBe(t(cutNote(TEXT_PREVIEW_BYTES, file.size)));
        expect(note).toMatch(/^Showing the first 2\.1 MB of \d\.\d MB\.$/);
        expect(view.element.textContent?.length).toBeLessThan(TEXT_PREVIEW_BYTES);
        expect(view.element.textContent).not.toContain('�');
    });

    it('says an empty file is empty', async () => {
        // Act
        const view = await textRenderer.renderAsync(request(new Blob([])));

        // Assert
        expect(view.note).toBe(EMPTY_TEXT);
    });

    it('refuses binary data under a text name', async () => {
        // Arrange
        const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);

        // Act
        const failure = await textRenderer.renderAsync(request(new Blob([png]), 'photo.txt'))
            .catch((error: unknown) => error);

        // Assert
        expect(failure).toBeInstanceOf(DocumentError);
        expect((failure as DocumentError).message).toBe(t(NOT_TEXT_TEXT));
    });

    it('lays a long text out in blocks of whole lines', async () => {
        // Arrange
        const lines = Array.from({ length: 30_000 }, (_, index) => `line ${index}`);

        // Act
        const view = await textRenderer.renderAsync(request(new Blob([lines.join('\n')])));
        const blocks = [...view.element.querySelectorAll('.text-document-block')].map(block => block.textContent ?? '');

        // Assert
        expect(blocks.length).toBeGreaterThan(1);
        expect(blocks.join('\n')).toBe(lines.join('\n'));
    });
});

describe('splitIntoBlocks', () => {
    it('cuts at line breaks, and the blocks joined with line breaks are the text again', () => {
        // Arrange
        const text = 'aaaa\nbbbb\ncccc\n\n\ndddd\neeee';

        // Act
        const blocks = splitIntoBlocks(text, 6);

        // Assert
        expect(blocks.join('\n')).toBe(text);
        expect(blocks.every(block => !block.endsWith('\n') || block === '\n')).toBe(true);
    });

    it('keeps a line longer than a block whole', () => {
        // Act
        const blocks = splitIntoBlocks(`${'x'.repeat(20)}\nshort`, 5);

        // Assert
        expect(blocks).toEqual(['x'.repeat(20), 'short']);
    });

    it('leaves a short text in one block', () => {
        // Act & Assert
        expect(splitIntoBlocks('one\ntwo')).toEqual(['one\ntwo']);
        expect(splitIntoBlocks('')).toEqual(['']);
    });
});
