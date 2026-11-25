import type { TranslationParams } from './translationTypes.js';

// The data attributes that carry translations on elements, and how they are applied:
//   data-translations-key="settings.title"          the element's whole text;
//   data-translations-aria-label="common.close"     an attribute's text, one data attribute per attribute;
//   data-translations-params='{"name":"Pixel 8"}'   the placeholders' values, shared by the text and attributes.
// An element with data-translations-key holds only that text, since applying it replaces the element's content.

export const KEY_ATTRIBUTE = 'data-translations-key';
export const PARAMS_ATTRIBUTE = 'data-translations-params';

// The attributes a translation can fill, each with the data attribute that holds its key.
export const TRANSLATED_ATTRIBUTES = Object.freeze({
    'aria-label': 'data-translations-aria-label',
    'aria-valuetext': 'data-translations-aria-valuetext',
    'title': 'data-translations-title',
    'placeholder': 'data-translations-placeholder',
    'alt': 'data-translations-alt',
    'content': 'data-translations-content',
    'label': 'data-translations-label',
    'data-tooltip': 'data-translations-tooltip',
});

export type TranslatedAttribute = keyof typeof TRANSLATED_ATTRIBUTES;

export const TRANSLATION_ATTRIBUTES: readonly string[] = Object.freeze([
    KEY_ATTRIBUTE,
    PARAMS_ATTRIBUTE,
    ...Object.values(TRANSLATED_ATTRIBUTES),
]);

const SELECTOR = [KEY_ATTRIBUTE, ...Object.values(TRANSLATED_ATTRIBUTES)].map(name => `[${name}]`).join(', ');

export type TranslateKey = (key: string, params: TranslationParams | undefined) => string;

function readParams(element: Element): TranslationParams | undefined {
    const json = element.getAttribute(PARAMS_ATTRIBUTE);
    if (json == null) {
        return undefined;
    }

    try {
        const parsed: unknown = JSON.parse(json);

        return parsed != null && typeof parsed === 'object' ? (parsed as TranslationParams) : undefined;
    } catch {
        return undefined;
    }
}

// Writes the element's text and attributes from its keys, touching only what differs.
export function translateElement(element: Element, translate: TranslateKey): void {
    const params = readParams(element);
    const key = element.getAttribute(KEY_ATTRIBUTE);
    if (key != null) {
        const text = translate(key, params);
        if (element.textContent !== text) {
            element.textContent = text;
        }
    }

    for (const [attribute, dataAttribute] of Object.entries(TRANSLATED_ATTRIBUTES)) {
        const attributeKey = element.getAttribute(dataAttribute);
        if (attributeKey == null) {
            continue;
        }

        const text = translate(attributeKey, params);
        if (element.getAttribute(attribute) !== text) {
            element.setAttribute(attribute, text);
        }
    }
}

// The root itself, when it is an element, and everything under it.
export function translateTree(root: ParentNode, translate: TranslateKey): void {
    if (root instanceof Element && root.matches(SELECTOR)) {
        translateElement(root, translate);
    }

    for (const element of root.querySelectorAll(SELECTOR)) {
        translateElement(element, translate);
    }
}

// Translates every element that is added under the root or whose data-translations attributes change, e.g. markup
// written without h(). Returns the function that stops watching.
export function observeTranslations(root: Element, translate: TranslateKey): () => void {
    const view = root.ownerDocument.defaultView;
    if (view?.MutationObserver == null) {
        return () => undefined;
    }

    const observer = new view.MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'attributes') {
                translateElement(record.target as Element, translate);
                continue;
            }

            for (const node of record.addedNodes) {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    translateTree(node as Element, translate);
                }
            }
        }
    });
    observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [...TRANSLATION_ATTRIBUTES],
    });

    return () => observer.disconnect();
}
