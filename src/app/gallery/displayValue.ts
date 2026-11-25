import { hasTranslation } from '../localization/translations.js';
import type { DisplayText, TranslationKey, TranslationValue } from '../localization/translationTypes.js';

// A DisplayText as the value of a placeholder, e.g. a file's status inside a row's accessible name: a translation,
// a bare key included, is translated in place and follows the language; any other string shows as it is.
export function displayValue(text: DisplayText): TranslationValue {
    if (typeof text !== 'string') {
        return text;
    }

    return hasTranslation(text) ? { key: text as TranslationKey } : text;
}
