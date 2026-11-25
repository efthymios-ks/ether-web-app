import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../core/logger.js';
import { createMemorySink } from '../../core/logSinks.js';
import type { DocumentKind } from '../../media/documentKind.js';
import { toDisplayString } from '../localization/translations.js';
import type { DisplayText } from '../localization/translationTypes.js';
import type { DocumentRendererTable } from './documentRenderers.js';
import { createDocumentStage } from './documentStage.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRenderer } from './documentTypes.js';

// One document in the viewer's stage: loading, the password prompt, the document, or why it didn't open.

function tableOf(renderer: DocumentRenderer): DocumentRendererTable {
    const loadAsync = async (): Promise<DocumentRenderer> => renderer;

    return {
        text: loadAsync,
        markdown: loadAsync,
        html: loadAsync,
        pdf: loadAsync,
        tiff: loadAsync,
        word: loadAsync,
        workbook: loadAsync,
    };
}

function fallback(text: DisplayText): HTMLElement {
    const element = document.createElement('p');
    element.className = 'fallback';
    element.textContent = toDisplayString(text);

    return element;
}

async function settleAsync(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) {
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

function open(renderer: DocumentRenderer, file: Blob = new Blob(['text']), kind: DocumentKind = 'pdf') {
    const sink = createMemorySink(50);
    const stage = createDocumentStage({
        kind,
        file,
        name: 'report.pdf',
        createFallback: fallback,
        logger: createLogger({ sinks: [sink] }).logger,
        renderers: tableOf(renderer),
    });
    document.body.append(stage.element);

    return { stage, sink };
}

describe('the document stage', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('shows a spinner while the renderer works, then the document', async () => {
        // Arrange
        let finish: (() => void) | undefined;
        const renderer: DocumentRenderer = {
            renderAsync: () => new Promise(resolve => {
                finish = () => resolve({ element: document.createElement('article'), dispose: () => undefined });
            }),
        };

        // Act
        const { stage } = open(renderer);
        await settleAsync();
        const whileLoading = stage.element.dataset.state;
        finish?.();
        await settleAsync();

        // Assert
        expect(whileLoading).toBe('loading');
        expect(stage.element.dataset.state).toBe('shown');
        expect(stage.element.querySelector('article')).not.toBeNull();
    });

    it('says a file over the renderer’s limit is too large, without reading it', async () => {
        // Arrange
        let calls = 0;
        const renderer: DocumentRenderer = {
            maxBytes: 3,
            renderAsync: async () => {
                calls++;

                return { element: document.createElement('div'), dispose: () => undefined };
            },
        };

        // Act
        const { stage } = open(renderer, new Blob(['four']));
        await settleAsync();

        // Assert
        expect(stage.element.querySelector('.fallback')?.textContent).toBe('Too large to preview here.');
        expect(calls).toBe(0);
    });

    it('shows a renderer’s own reason, and a plain one for an unexpected failure, which it logs', async () => {
        // Arrange
        const unreadable: DocumentRenderer = {
            renderAsync: async () => {
                throw new DocumentError('unreadable', 'This PDF can’t be shown.');
            },
        };
        const broken: DocumentRenderer = {
            renderAsync: async () => {
                throw new TypeError('a bug');
            },
        };

        // Act
        const first = open(unreadable);
        const second = open(broken);
        await settleAsync();

        // Assert
        expect(first.stage.element.querySelector('.fallback')?.textContent).toBe('This PDF can’t be shown.');
        expect(first.sink.entries()).toEqual([]);
        expect(second.stage.element.querySelector('.fallback')?.textContent).toBe('This file could not be opened.');
        expect(second.sink.entries().map(entry => entry.msg)).toEqual(['a document preview failed']);
    });

    it('leaves the focus alone at a first password, and takes it after a wrong one', async () => {
        // Arrange
        const outside = document.createElement('button');
        document.body.append(outside);
        outside.focus();
        const renderer: DocumentRenderer = {
            renderAsync: async request => {
                await request.askPasswordAsync('needed');
                await request.askPasswordAsync('incorrect');

                return new Promise(() => undefined);
            },
        };

        // Act
        const { stage } = open(renderer);
        await settleAsync();
        const firstFocus = document.activeElement;
        const input = stage.element.querySelector<HTMLInputElement>('.password-prompt-input');
        if (input != null) {
            input.value = 'guess';
        }

        stage.element.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
        await settleAsync();

        // Assert
        expect(firstFocus).toBe(outside);
        expect(document.activeElement).toBe(stage.element.querySelector('.password-prompt-input'));
    });

    it('lets go of the document, and of an open password prompt, when disposed', async () => {
        // Arrange
        let disposed = 0;
        let asked: Promise<string | undefined> | undefined;
        const shown: DocumentRenderer = {
            renderAsync: async () => ({ element: document.createElement('div'), dispose: () => disposed++ }),
        };
        const asking: DocumentRenderer = {
            renderAsync: request => {
                asked = request.askPasswordAsync('needed');

                return new Promise(() => undefined);
            },
        };
        const first = open(shown);
        const second = open(asking);
        await settleAsync();

        // Act
        first.stage.dispose();
        second.stage.dispose();

        // Assert
        expect(disposed).toBe(1);
        await expect(asked).resolves.toBeUndefined();
    });
});
