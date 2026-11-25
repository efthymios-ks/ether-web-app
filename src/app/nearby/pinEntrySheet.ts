import { isValidPin, MAX_PIN_DIGITS, MIN_PIN_DIGITS } from '../../core/pin.js';
import type { NearbyDevice } from '../../discovery/discoveryTypes.js';
import { dialogIcon } from '../dialogs.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h, setText, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey, TranslationText } from '../localization/translationTypes.js';
import { createPinInput } from '../settings/pinInput.js';

// "Enter X's PIN": asked before a request to a nearby device that has a PIN (SP-10). Connect sends the request
// with a proof of the PIN, and a right one connects without an Accept there.
// Cancel, Escape and the backdrop send nothing.

export const WRONG_PIN_TEXT: TranslationKey = 'nearby.pin.wrong';

const DIGITS = Object.freeze({ min: MIN_PIN_DIGITS, max: MAX_PIN_DIGITS });

export interface PinEntryOptions {
    readonly device: NearbyDevice;
    // Shown at once, e.g. WRONG_PIN_TEXT after the device turned the last PIN down.
    readonly error?: TranslationText;
    readonly onSubmit: (pin: string) => void;
    readonly onCancel: () => void;
}

export function openPinEntrySheet(dialogs: Dialogs, options: PinEntryOptions): ModalHandle {
    const { name } = options.device;
    let handle: ModalHandle | undefined;

    const error = h('p', {
        class: 'form-error',
        ...(options.error == null ? {} : { translation: options.error }),
        attrs: { id: 'pin-entry-error', role: 'alert' },
    });
    const input = createPinInput({
        label: { key: 'nearby.pin.label' },
        placeholder: { key: 'nearby.pin.label' },
        autocomplete: 'one-time-code',
        describedBy: 'pin-entry-help pin-entry-error',
        onInput: () => setText(error, ''),
    });

    const submit = (): void => {
        const pin = input.value;
        if (!isValidPin(pin)) {
            setTranslation(error, pin === '' ? 'nearby.pin.empty' : { key: 'common.pinFormat', params: DIGITS });
            input.focus();

            return;
        }

        handle?.close();
        options.onSubmit(pin);
    };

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
                    h('button', {
                        class: 'button',
                        translation: 'common.cancel',
                        dataset: { action: 'cancel' },
                        attrs: { type: 'button' },
                        on: {
                            click: () => {
                                handle?.close();
                                options.onCancel();
                            },
                        },
                    }),
                    h('button', {
                        class: 'button button-primary',
                        translation: 'common.connect',
                        dataset: { action: 'connect-with-pin' },
                        attrs: { type: 'submit' },
                    }),
                ],
            }),
        ],
        on: {
            submit: event => {
                event.preventDefault();
                submit();
            },
        },
    });
    const content = h('div', {
        class: 'dialog-body',
        children: [
            h('p', {
                class: 'dialog-message',
                translation: { key: 'nearby.pin.text', params: { name } },
                attrs: { id: 'pin-entry-help' },
            }),
            form,
        ],
    });

    handle = dialogs.openModal({
        title: { key: 'nearby.pin.title', params: { name } },
        icon: dialogIcon(ICONS.lock),
        content,
        variant: 'sheet',
        onDismiss: options.onCancel,
        initialFocus: input,
    });
    handle.element.dataset.sheet = 'pin-entry';

    return handle;
}
