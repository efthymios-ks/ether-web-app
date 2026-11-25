import { dialogIcon } from '../dialogs.js';
import { h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { Translation } from '../localization/translationTypes.js';

// The password of a protected document, asked for where the document shows. Every renderer of a format that can
// be locked shares it: the PDF renderer answers pdf.js with it, and a renderer that tries a password itself
// loops with unlockWithPasswordAsync. A password goes to the renderer and nowhere else: the field is emptied as
// it is sent, and nothing stores or logs it.

// Why the password is asked for: the first time, or again after a wrong one.
export type PasswordReason = 'needed' | 'incorrect';

// Resolves with the password, or undefined when the user cancels.
export type PasswordPrompt = (reason: PasswordReason) => Promise<string | undefined>;

export const PASSWORD_TITLE: Translation = Object.freeze({ key: 'documents.password.title' });
export const PASSWORD_CLOSED_TEXT: Translation = Object.freeze({ key: 'documents.password.closed' });

const REASON_TEXT: Readonly<Record<PasswordReason, Translation>> = Object.freeze({
    needed: Object.freeze({ key: 'documents.password.needed' }),
    incorrect: Object.freeze({ key: 'documents.password.incorrect' }),
});

export interface PasswordFormOptions {
    readonly fileName: string;
    readonly reason: PasswordReason;
    readonly onSubmit: (password: string) => void;
    readonly onCancel: () => void;
}

export interface PasswordForm {
    readonly element: HTMLElement;
    focus(): void;
}

function heading(): HTMLElement[] {
    return [dialogIcon(ICONS.lock), h('h3', { class: 'password-prompt-title', translation: PASSWORD_TITLE })];
}

// The lock, the title, why it asks, the password field, then Cancel and Open.
export function createPasswordForm(options: PasswordFormOptions): PasswordForm {
    const isRetry = options.reason === 'incorrect';
    const input = h('input', {
        class: 'text-input password-prompt-input',
        attrs: {
            'type': 'password',
            'autocomplete': 'off',
            'autocapitalize': 'off',
            'spellcheck': 'false',
            'enterkeyhint': 'go',
            'aria-describedby': 'password-prompt-message',
        },
        translatedAttrs: { 'aria-label': 'documents.password.field' },
    });
    const message = h('p', {
        class: 'password-prompt-message',
        translation: REASON_TEXT[options.reason],
        attrs: { id: 'password-prompt-message', role: isRetry ? 'alert' : null },
        dataset: isRetry ? { tone: 'fail' } : {},
    });
    const form = h('form', {
        class: 'password-prompt',
        dataset: { reason: options.reason },
        translatedAttrs: { 'aria-label': { key: 'documents.password.form', params: { name: options.fileName } } },
        attrs: { novalidate: true },
        children: [
            ...heading(),
            message,
            input,
            h('div', {
                class: 'password-prompt-actions',
                children: [
                    h('button', {
                        class: 'button',
                        translation: 'common.cancel',
                        dataset: { action: 'password-cancel' },
                        attrs: { type: 'button' },
                        on: { click: () => options.onCancel() },
                    }),
                    h('button', {
                        class: 'button button-primary',
                        translation: 'documents.password.open',
                        dataset: { action: 'password-open' },
                        attrs: { type: 'submit' },
                    }),
                ],
            }),
        ],
    });

    form.addEventListener('submit', event => {
        event.preventDefault();
        const password = input.value;
        if (password === '') {
            input.focus();

            return;
        }

        input.value = '';
        options.onSubmit(password);
    });

    return { element: form, focus: () => input.focus({ preventScroll: true }) };
}

// What shows after Cancel: the document stays closed, with a way back to the password field.
export function createPasswordClosed(options: { readonly onRetry: () => void }): HTMLElement {
    return h('div', {
        class: 'password-prompt',
        dataset: { reason: 'cancelled' },
        children: [
            ...heading(),
            h('p', { class: 'password-prompt-message', translation: PASSWORD_CLOSED_TEXT }),
            h('div', {
                class: 'password-prompt-actions',
                children: [
                    h('button', {
                        class: 'button button-primary',
                        translation: 'documents.password.enter',
                        dataset: { action: 'password-retry' },
                        attrs: { type: 'button' },
                        on: { click: () => options.onRetry() },
                    }),
                ],
            }),
        ],
    });
}

// Asks until a password opens the file: what it opened, or undefined after Cancel. A wrong password, for which
// `tryPasswordAsync` resolves undefined, asks again and says so.
export async function unlockWithPasswordAsync<Opened>(
    askPasswordAsync: PasswordPrompt,
    tryPasswordAsync: (password: string) => Promise<Opened | undefined>,
): Promise<Opened | undefined> {
    let reason: PasswordReason = 'needed';
    for (;;) {
        const password = await askPasswordAsync(reason);
        if (password == null) {
            return undefined;
        }

        const opened = await tryPasswordAsync(password);
        if (opened !== undefined) {
            return opened;
        }

        reason = 'incorrect';
    }
}
