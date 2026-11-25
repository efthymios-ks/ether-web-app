import type { Client } from '../../client/clientTypes.js';
import type { Logger } from '../../core/logger.js';
import { isValidPin, MAX_PIN_DIGITS, MIN_PIN_DIGITS } from '../../core/pin.js';
import { dialogIcon } from '../dialogs.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h, setText, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey, TranslationText } from '../localization/translationTypes.js';
import { createPinInput } from './pinInput.js';

// The Set a PIN sheet (SP-09): 4 to 8 digits, and Remove PIN once there is one. Nearby devices must then enter
// the PIN to connect, and a right one connects without an Accept here. It opens from the Settings row, and is
// exported for Home's PIN beside the name. The PIN is saved as a setting and never shown or logged.

export interface PinSheetOptions {
    readonly client: Client;
    readonly dialogs: Dialogs;
    readonly logger: Logger;
}

export const PIN_SHEET_TEXT: TranslationKey = 'settings.pinSheet.text';

const DIGITS = Object.freeze({ min: MIN_PIN_DIGITS, max: MAX_PIN_DIGITS });

export function openPinSheet(options: PinSheetOptions): ModalHandle {
    const { client, dialogs, logger } = options;
    const hasPin = client.settings.pin != null;
    let handle: ModalHandle | undefined;
    let isSaving = false;

    const error = h('p', { class: 'form-error', attrs: { id: 'pin-sheet-error', role: 'alert' } });
    const showError = (text: TranslationText | undefined): void => {
        if (text == null) {
            setText(error, '');
        } else {
            setTranslation(error, text);
        }
    };
    const input = createPinInput({
        label: { key: 'settings.pinSheet.label', params: DIGITS },
        placeholder: { key: 'settings.pinSheet.placeholder', params: DIGITS },
        autocomplete: 'off',
        describedBy: 'pin-sheet-help pin-sheet-error',
        onInput: () => showError(undefined),
    });

    const applyAsync = async (pin: string | null): Promise<void> => {
        isSaving = true;
        try {
            await client.configureAsync({ pin });
            logger.info('app', pin == null ? 'PIN removed' : 'PIN set');
            handle?.close();
            dialogs.toast({ key: pin == null ? 'settings.pin.removed' : 'settings.pinSheet.set' }, { tone: 'ok' });
        } catch (failure) {
            logger.warn('app', 'PIN not saved', failure);
            showError('settings.pinSheet.failed');
        } finally {
            isSaving = false;
        }
    };

    const save = (): void => {
        const pin = input.value;
        if (!isValidPin(pin)) {
            showError({ key: 'common.pinFormat', params: DIGITS });
            input.focus();

            return;
        }

        void applyAsync(pin);
    };

    const removeButton = hasPin
        ? h('button', {
            class: 'button button-danger',
            translation: 'settings.pin.remove',
            dataset: { action: 'remove-pin' },
            attrs: { type: 'button' },
            on: {
                click: () => {
                    if (!isSaving) {
                        void applyAsync(null);
                    }
                },
            },
        })
        : null;
    const form = h('form', {
        class: 'pin-form',
        attrs: { novalidate: true },
        children: [
            input,
            error,
            h('div', {
                class: 'dialog-actions',
                dataset: { layout: 'row' },
                children: [
                    removeButton,
                    h('button', {
                        class: 'button',
                        translation: 'common.cancel',
                        dataset: { action: 'cancel' },
                        attrs: { type: 'button' },
                        on: { click: () => handle?.close() },
                    }),
                    h('button', {
                        class: 'button button-primary',
                        translation: 'common.save',
                        attrs: { type: 'submit' },
                    }),
                ],
            }),
        ],
        on: {
            submit: event => {
                event.preventDefault();
                if (!isSaving) {
                    save();
                }
            },
        },
    });
    const content = h('div', {
        class: 'dialog-body',
        children: [
            h('p', { class: 'dialog-message', translation: PIN_SHEET_TEXT, attrs: { id: 'pin-sheet-help' } }),
            form,
        ],
    });

    handle = dialogs.openModal({
        title: { key: hasPin ? 'settings.pinSheet.changeTitle' : 'settings.pinSheet.setTitle' },
        icon: dialogIcon(ICONS.lock),
        content,
        variant: 'sheet',
        initialFocus: input,
    });
    handle.element.dataset.sheet = 'pin';

    return handle;
}
