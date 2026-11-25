import { KEY_ATTRIBUTE, PARAMS_ATTRIBUTE, TRANSLATED_ATTRIBUTES } from './localization/domTranslation.js';
import type { TranslatedAttribute } from './localization/domTranslation.js';
import type { DisplayText, TranslationParams, TranslationText } from './localization/translationTypes.js';
import { applyElementTranslations, hasTranslation } from './localization/translations.js';

export type AttributeValue = string | number | boolean | null | undefined;

// Builds elements without innerHTML. `html` is for trusted, generated markup only (e.g. the QR SVG);
// never pass received names or metadata through it.
//
// Words the user sees come from the translation files (src/app/localization): `translation` sets the element's
// text from a key, `translatedAttrs` its aria-label, title, placeholder or tooltip, and both follow the language,
// also after a switch:
//   h('button', { translation: 'common.cancel' })
//   h('p', { translation: { key: 'home.connected.open', params: { name } } })
//   h('button', { translatedAttrs: { 'aria-label': 'common.close', 'data-tooltip': 'common.close' } })
// `text` is for words that are not translated: names, sizes, codes, the brand.
export interface ElementOptions {
    readonly class?: string;
    readonly text?: string;
    readonly translation?: TranslationText;
    // The text and the attributes of one element share its values: give each placeholder one meaning.
    readonly translatedAttrs?: Readonly<Partial<Record<TranslatedAttribute, TranslationText>>>;
    readonly html?: string;
    readonly attrs?: Readonly<Record<string, AttributeValue>>;
    readonly dataset?: Readonly<Record<string, string>>;
    readonly on?: Readonly<Record<string, EventListener>>;
    readonly aria?: Readonly<Record<string, string>>;
    readonly children?: ReadonlyArray<Node | string | null | undefined>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    options?: ElementOptions,
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);

    if (options?.class != null) {
        element.className = options.class;
    }

    if (options?.text != null) {
        element.textContent = options.text;
    }

    if (options?.html != null) {
        element.innerHTML = options.html;
    }

    if (options?.attrs != null) {
        for (const [name, value] of Object.entries(options.attrs)) {
            applyAttribute(element, name, value);
        }
    }

    if (options?.dataset != null) {
        for (const [name, value] of Object.entries(options.dataset)) {
            element.dataset[name] = value;
        }
    }

    if (options?.aria != null) {
        for (const [name, value] of Object.entries(options.aria)) {
            element.setAttribute(`aria-${name}`, value);
        }
    }

    if (options?.translation != null || options?.translatedAttrs != null) {
        writeTranslation(element, options.translation, options.translatedAttrs);
    }

    if (options?.on != null) {
        for (const [event, handler] of Object.entries(options.on)) {
            element.addEventListener(event, handler);
        }
    }

    if (options?.children != null) {
        for (const child of options.children) {
            if (child == null) {
                continue;
            }

            if (typeof child === 'string') {
                element.append(document.createTextNode(child));
            }
            else {
                element.append(child);
            }
        }
    }

    return element;
}

// The options that show a DisplayText: a translation through `translation`, a plain string through `text`.
// A string that is a key of the translation files is translated too, so a bare key never shows as code.
export function displayText(value: DisplayText): Pick<ElementOptions, 'text' | 'translation'> {
    if (typeof value !== 'string') {
        return { translation: value };
    }

    return hasTranslation(value) ? { translation: value as TranslationText } : { text: value };
}

// Live text that is not translated (a name, a size): written only when it differs, and the element stops
// following the language.
export function setText(element: Element, text: string): void {
    if (element.hasAttribute(KEY_ATTRIBUTE)) {
        element.removeAttribute(KEY_ATTRIBUTE);
    }

    if (element.textContent !== text) {
        element.textContent = text;
    }
}

// Live translated text: the element's key and values change only when they differ, and it follows the language.
export function setTranslation(element: Element, text: TranslationText): void {
    writeTranslation(element, text, undefined);
}

export function setTranslatedAttribute(element: Element, attribute: TranslatedAttribute, text: TranslationText): void {
    writeTranslation(element, undefined, { [attribute]: text });
}

export function setDisplayText(element: Element, value: DisplayText): void {
    const options = displayText(value);
    if (options.translation == null) {
        setText(element, options.text ?? '');
    } else {
        setTranslation(element, options.translation);
    }
}

export function clear(element: Element): void {
    while (element.firstChild != null) {
        element.removeChild(element.firstChild);
    }
}

function keyOf(text: TranslationText): string {
    return typeof text === 'string' ? text : text.key;
}

function paramsOf(text: TranslationText | undefined): TranslationParams | undefined {
    return text == null || typeof text === 'string' ? undefined : text.params;
}

function setAttributeIfChanged(element: Element, name: string, value: string): void {
    if (element.getAttribute(name) !== value) {
        element.setAttribute(name, value);
    }
}

// Writes the keys and their values as data attributes, then the words, at once rather than when the observer
// runs, so the element reads right straight away. Values, when given, replace the element's values.
function writeTranslation(
    element: Element,
    text: TranslationText | undefined,
    attributes: Readonly<Partial<Record<TranslatedAttribute, TranslationText>>> | undefined,
): void {
    const entries = Object.entries(attributes ?? {}) as Array<[TranslatedAttribute, TranslationText]>;
    const givenParams = [paramsOf(text), ...entries.map(([, value]) => paramsOf(value))]
        .filter(params => params != null);
    if (text != null) {
        setAttributeIfChanged(element, KEY_ATTRIBUTE, keyOf(text));
    }

    for (const [attribute, value] of entries) {
        setAttributeIfChanged(element, TRANSLATED_ATTRIBUTES[attribute], keyOf(value));
    }

    if (givenParams.length > 0) {
        setAttributeIfChanged(element, PARAMS_ATTRIBUTE, JSON.stringify(Object.assign({}, ...givenParams)));
    }

    applyElementTranslations(element);
}

function applyAttribute(element: HTMLElement, name: string, value: AttributeValue): void {
    if (value === null || value === undefined || value === false) {
        element.removeAttribute(name);

        return;
    }

    if (value === true) {
        element.setAttribute(name, '');

        return;
    }

    element.setAttribute(name, String(value));
}
