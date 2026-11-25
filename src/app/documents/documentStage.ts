import type { Logger } from '../../core/logger.js';
import type { DocumentKind } from '../../media/documentKind.js';
import { displayText, h } from '../dom.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';
import { DOCUMENT_RENDERERS } from './documentRenderers.js';
import type { DocumentRendererTable } from './documentRenderers.js';
import { DocumentError, tooLarge } from './documentTypes.js';
import type { DocumentView } from './documentTypes.js';
import { createPasswordClosed, createPasswordForm } from './passwordPrompt.js';
import type { PasswordReason } from './passwordPrompt.js';

// One document in the viewer's stage: a spinner while its renderer loads and reads the file, the password
// prompt of a protected file, then the document itself, or the file's icon with the reason it didn't open.

export const CANNOT_OPEN_DOCUMENT_TEXT: Translation = Object.freeze({ key: 'documents.cannotOpen' });

export interface DocumentStageOptions {
    readonly kind: DocumentKind;
    readonly file: Blob;
    readonly name: string;
    // The file's icon over a line of text, shown in place of a document that didn't open.
    readonly createFallback: (text: DisplayText) => HTMLElement;
    readonly logger?: Logger;
    // Test seam for the renderers.
    readonly renderers?: DocumentRendererTable;
}

export interface DocumentStage {
    readonly element: HTMLElement;
    // Stops reading and drawing, and lets go of the document.
    dispose(): void;
}

export function createDocumentStage(options: DocumentStageOptions): DocumentStage {
    const renderers = options.renderers ?? DOCUMENT_RENDERERS;
    const element = h('div', { class: 'document-stage', dataset: { kind: options.kind } });
    let controller = new AbortController();
    let view: DocumentView | undefined;
    let cancelPassword: (() => void) | undefined;
    let isDisposed = false;

    const show = (state: string, ...children: Node[]): void => {
        element.dataset.state = state;
        element.replaceChildren(...children);
    };

    const showLoading = (label: TranslationKey): void => {
        show('loading', h('span', {
            class: 'spinner',
            translatedAttrs: { 'aria-label': label },
            attrs: { role: 'status' },
        }));
    };

    // The prompt in place of the document. A password goes straight to the renderer; the spinner shows while
    // the renderer tries it.
    const askPasswordAsync = (reason: PasswordReason, takesFocus: boolean): Promise<string | undefined> => (
        new Promise(resolve => {
            const finish = (password: string | undefined): void => {
                cancelPassword = undefined;
                if (password != null) {
                    showLoading('documents.opening');
                }

                resolve(password);
            };
            const form = createPasswordForm({
                fileName: options.name,
                reason,
                onSubmit: password => finish(password),
                onCancel: () => finish(undefined),
            });
            cancelPassword = () => finish(undefined);
            show('password', form.element);
            if (takesFocus) {
                form.focus();
            }
        })
    );

    const showClosed = (): void => {
        const closed = createPasswordClosed({
            onRetry: () => {
                void openAsync(true);
            },
        });
        show('closed', closed);
    };

    // `isAskedFor` says the user asked for the password field with Enter password, so the field takes the
    // focus. A document that asks by itself leaves the focus where it is, so arrow keys and swipes still move
    // through the files; after a wrong password the field takes it back.
    const openAsync = async (isAskedFor: boolean): Promise<void> => {
        controller = new AbortController();
        const { signal } = controller;
        showLoading('common.loading');
        try {
            const renderer = await renderers[options.kind]();
            if (renderer.maxBytes != null && options.file.size > renderer.maxBytes) {
                throw tooLarge();
            }

            const opened = await renderer.renderAsync({
                file: options.file,
                name: options.name,
                signal,
                askPasswordAsync: reason => askPasswordAsync(reason, isAskedFor || reason === 'incorrect'),
            });
            if (signal.aborted) {
                opened.dispose();

                return;
            }

            view = opened;
            const note = opened.note == null ? [] : [h('p', { class: 'document-note', ...displayText(opened.note) })];
            show('shown', opened.element, ...note);
        } catch (error) {
            if (signal.aborted) {
                return;
            }

            if (error instanceof DocumentError && error.failure === 'password-cancelled') {
                showClosed();

                return;
            }

            if (!(error instanceof DocumentError)) {
                options.logger?.warn('app', 'a document preview failed', { kind: options.kind, error });
            }

            const text = error instanceof DocumentError ? error.text : CANNOT_OPEN_DOCUMENT_TEXT;
            show('failed', options.createFallback(text));
        }
    };

    void openAsync(false);

    return {
        element,
        dispose: () => {
            if (isDisposed) {
                return;
            }

            isDisposed = true;
            controller.abort();
            cancelPassword?.();
            view?.dispose();
            view = undefined;
        },
    };
}
