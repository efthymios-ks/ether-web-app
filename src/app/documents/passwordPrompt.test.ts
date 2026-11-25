import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage, t } from '../localization/translations.js';
import {
    createPasswordClosed,
    createPasswordForm,
    PASSWORD_CLOSED_TEXT,
    PASSWORD_TITLE,
    unlockWithPasswordAsync,
} from './passwordPrompt.js';
import type { PasswordForm, PasswordReason } from './passwordPrompt.js';

// The password prompt every protected document shares: its words, Open and Cancel, and the loop that asks again
// after a wrong password.

interface Answers {
    readonly submitted: string[];
    cancels: number;
}

function mount(reason: PasswordReason): { readonly form: PasswordForm; readonly answers: Answers } {
    const answers: Answers = { submitted: [], cancels: 0 };
    const form = createPasswordForm({
        fileName: 'statement.pdf',
        reason,
        onSubmit: password => answers.submitted.push(password),
        onCancel: () => {
            answers.cancels++;
        },
    });
    document.body.append(form.element);

    return { form, answers };
}

function input(): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>('.password-prompt-input');
}

function submit(password: string): void {
    const field = input();
    if (field != null) {
        field.value = password;
    }

    document.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
}

describe('the password prompt', () => {
    afterEach(() => {
        setLanguage('en');
        localStorage.clear();
        document.body.replaceChildren();
    });

    it('says the document is protected and asks for its password, with Cancel and Open', () => {
        // Act
        const { form } = mount('needed');

        // Assert
        expect(form.element.querySelector('.password-prompt-title')?.textContent).toBe(t(PASSWORD_TITLE));
        expect(t(PASSWORD_TITLE)).toBe('This document is protected with a password');
        expect(form.element.querySelector('.password-prompt-message')?.textContent)
            .toBe('Enter its password to open it.');
        expect(form.element.getAttribute('aria-label')).toBe('Password for statement.pdf');
        expect(input()?.type).toBe('password');
        expect(input()?.getAttribute('autocomplete')).toBe('off');
        expect([...form.element.querySelectorAll('button')].map(button => button.textContent))
            .toEqual(['Cancel', 'Open']);
    });

    it('asks in Greek, in the polite plural, and changes language in place', () => {
        // Arrange
        const { form } = mount('incorrect');
        const read = () => ({
            title: form.element.querySelector('.password-prompt-title')?.textContent,
            message: form.element.querySelector('.password-prompt-message')?.textContent,
            field: input()?.getAttribute('aria-label'),
            name: form.element.getAttribute('aria-label'),
            buttons: [...form.element.querySelectorAll('button')].map(button => button.textContent),
        });

        // Act
        setLanguage('el');
        const greek = read();
        setLanguage('en');

        // Assert
        expect(greek).toEqual({
            title: 'Αυτό το έγγραφο προστατεύεται με κωδικό πρόσβασης',
            message: 'Ο κωδικός πρόσβασης δεν είναι σωστός. Δοκιμάστε ξανά.',
            field: 'Κωδικός πρόσβασης',
            name: 'Κωδικός πρόσβασης για το αρχείο statement.pdf',
            buttons: ['Ακύρωση', 'Άνοιγμα'],
        });
        expect(read().title).toBe('This document is protected with a password');
    });

    it('hands the password over with Open and empties the field, so the prompt keeps no copy', () => {
        // Arrange
        const { answers } = mount('needed');

        // Act
        submit('correct horse');

        // Assert
        expect(answers.submitted).toEqual(['correct horse']);
        expect(input()?.value).toBe('');
    });

    it('sends nothing for an empty field', () => {
        // Arrange
        const { answers } = mount('needed');

        // Act
        submit('');

        // Assert
        expect(answers.submitted).toEqual([]);
        expect(document.activeElement).toBe(input());
    });

    it('says a wrong password was wrong, as an alert', () => {
        // Act
        const { form } = mount('incorrect');
        const message = form.element.querySelector<HTMLElement>('.password-prompt-message');

        // Assert
        expect(message?.textContent).toBe('That password is incorrect. Try again.');
        expect(message?.getAttribute('role')).toBe('alert');
        expect(message?.dataset.tone).toBe('fail');
    });

    it('cancels with Cancel', () => {
        // Arrange
        const { answers } = mount('needed');

        // Act
        document.querySelector<HTMLButtonElement>('[data-action="password-cancel"]')?.click();

        // Assert
        expect(answers.cancels).toBe(1);
        expect(answers.submitted).toEqual([]);
    });

    it('says a cancelled document stays closed, and offers the password again', () => {
        // Arrange
        let retries = 0;
        const closed = createPasswordClosed({
            onRetry: () => {
                retries++;
            },
        });

        // Act
        closed.querySelector<HTMLButtonElement>('[data-action="password-retry"]')?.click();

        // Assert
        expect(closed.textContent).toContain(t(PASSWORD_TITLE));
        expect(closed.textContent).toContain(t(PASSWORD_CLOSED_TEXT));
        expect(retries).toBe(1);
    });
});

describe('unlockWithPasswordAsync', () => {
    it('asks until a password opens the file, saying when one was wrong', async () => {
        // Arrange
        const reasons: PasswordReason[] = [];
        const answers = ['first guess', 'second guess', 'right'];

        // Act
        const opened = await unlockWithPasswordAsync(
            async reason => {
                reasons.push(reason);

                return answers[reasons.length - 1];
            },
            async password => (password === 'right' ? 'the workbook' : undefined),
        );

        // Assert
        expect(opened).toBe('the workbook');
        expect(reasons).toEqual(['needed', 'incorrect', 'incorrect']);
    });

    it('gives up on Cancel without trying anything', async () => {
        // Arrange
        const tried: string[] = [];

        // Act
        const opened = await unlockWithPasswordAsync(async () => undefined, async password => {
            tried.push(password);

            return 'never';
        });

        // Assert
        expect(opened).toBeUndefined();
        expect(tried).toEqual([]);
    });
});
