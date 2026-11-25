import { toPinDigits } from '../../core/pin.js';
import { h, setTranslatedAttribute } from '../dom.js';
import type { DisplayText, TranslationText } from '../localization/translationTypes.js';
import { hasTranslation } from '../localization/translations.js';

// A PIN field for the Set a PIN and Enter X's PIN sheets: a numeric keypad on phones (inputmode and pattern),
// and digits only, at most 8: anything else typed or pasted is dropped as it comes in,
// so "1234 5678" pastes whole.

export interface PinInputOptions {
    readonly label: DisplayText;
    readonly placeholder: DisplayText;
    // one-time-code lets a phone offer a code it just received; off for a new PIN.
    readonly autocomplete: 'off' | 'one-time-code';
    // The ids of the sheet's help text and error line.
    readonly describedBy: string;
    readonly onInput?: () => void;
}

// A translation follows the language; a plain string stays as it is.
function setAttributeText(input: HTMLInputElement, name: 'placeholder' | 'aria-label', text: DisplayText): void {
    if (typeof text === 'string' && !hasTranslation(text)) {
        input.setAttribute(name, text);
    } else {
        setTranslatedAttribute(input, name, text as TranslationText);
    }
}

export function createPinInput(options: PinInputOptions): HTMLInputElement {
    const input = h('input', {
        class: 'text-input pin-input',
        attrs: {
            'type': 'text',
            'inputmode': 'numeric',
            'pattern': '[0-9]*',
            'autocomplete': options.autocomplete,
            'autocapitalize': 'off',
            'spellcheck': 'false',
            'enterkeyhint': 'done',
            'aria-describedby': options.describedBy,
        },
        dataset: { role: 'pin' },
    });
    setAttributeText(input, 'placeholder', options.placeholder);
    setAttributeText(input, 'aria-label', options.label);
    input.addEventListener('input', () => {
        const digits = toPinDigits(input.value);
        if (input.value !== digits) {
            input.value = digits;
        }

        options.onInput?.();
    });

    return input;
}
