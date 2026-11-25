import el from './el.json';
import en from './en.json';
import { observeTranslations, translateElement, translateTree } from './domTranslation.js';
import type { TranslateKey } from './domTranslation.js';
import type { DisplayText, TranslationParams, TranslationText, Language } from './translationTypes.js';
import { createTranslator } from './translator.js';
import type { Catalog } from './translator.js';

// The page's language: English or Greek, one JSON file each in src/app/localization, bundled so nothing is fetched.
// Each device keeps its own choice under `ether.language`, like the theme; with none stored, Greek when the
// browser's first preferred language is Greek, otherwise English. <html lang> follows, and a switch translates
// the whole page in place: elements keep their identity, focus and scroll, and only their words change.
// Until startTranslations runs, as in tests, the page is in English.

export interface LanguageOption {
    readonly code: Language;
    // Each language is named in its own words in the picker.
    readonly name: string;
}

export const LANGUAGES: readonly LanguageOption[] = Object.freeze([
    { code: 'en', name: 'English' },
    { code: 'el', name: 'Ελληνικά' },
]);

export const LANGUAGE_STORAGE_KEY = 'ether.language';

export interface LanguageStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export interface StartTranslationsOptions {
    readonly document?: Document;
    readonly storage?: LanguageStorage;
    // The browser's preferred languages, most wanted first; navigator.languages by default.
    readonly preferredLanguages?: readonly string[];
}

type MissingKeyHandler = (key: string, language: Language) => void;

const handlers = new Set<(language: Language) => void>();
let language: Language = 'en';
let formatLocale: string | undefined;
let activeDocument: Document | undefined;
let activeStorage: LanguageStorage | undefined;
let activePreferred: readonly string[] | undefined;
let missingKeyHandler: MissingKeyHandler | undefined;

const translator = createTranslator({
    catalogs: { en: en as Catalog, el: el as Catalog },
    fallback: 'en',
    onMissing: (key, missingIn) => missingKeyHandler?.(key, missingIn),
});

export function isLanguage(value: unknown): value is Language {
    return LANGUAGES.some(option => option.code === value);
}

// Greek when the first preferred language is Greek ("el", "el-GR"), otherwise English.
export function detectLanguage(preferred: readonly string[]): Language {
    return preferred[0]?.toLowerCase().split('-')[0] === 'el' ? 'el' : 'en';
}

function browserLanguages(): readonly string[] {
    if (activePreferred != null) {
        return activePreferred;
    }

    const browser = globalThis.navigator;
    if (browser == null) {
        return [];
    }

    return browser.languages?.length > 0 ? browser.languages : [browser.language].filter(tag => tag != null);
}

function safeLocalStorage(): LanguageStorage | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined;
    }
}

function readStoredLanguage(storage: LanguageStorage | undefined): Language | undefined {
    try {
        const stored = storage?.getItem(LANGUAGE_STORAGE_KEY);

        return isLanguage(stored) ? stored : undefined;
    } catch {
        return undefined;
    }
}

export function getLanguage(): Language {
    return language;
}

// The locale numbers and dates are formatted in: the browser's own variant of the language when it lists one
// (English on a British browser keeps "23 Nov 2026, 14:05"), otherwise the language itself.
export function getFormatLocale(): string {
    if (formatLocale == null) {
        const variant = browserLanguages().find(tag => tag.toLowerCase().split('-')[0] === language);
        try {
            formatLocale = variant == null ? language : (Intl.getCanonicalLocales(variant)[0] ?? language);
        } catch {
            formatLocale = language;
        }
    }

    return formatLocale;
}

// The text of a key in the current language.
export function t(text: TranslationText, params?: TranslationParams): string {
    return translator.translate(language, getFormatLocale(), text, params);
}

export function hasTranslation(key: string): boolean {
    return translator.hasKey(key);
}

// A dialog's or toast's text as a string: a translation in the current language, or the string as it is.
export function toDisplayString(text: DisplayText): string {
    return typeof text !== 'string' || hasTranslation(text) ? t(text as TranslationText) : text;
}

const translateKey: TranslateKey = (key, params) => t(key as TranslationText, params);

// Translates the root and every element under it that carries data-translations attributes.
export function applyTranslations(root: ParentNode): void {
    translateTree(root, translateKey);
}

// Translates one element from its own data-translations attributes.
export function applyElementTranslations(element: Element): void {
    translateElement(element, translateKey);
}

function currentDocument(): Document | undefined {
    return activeDocument ?? globalThis.document;
}

function applyToDocument(): void {
    const doc = currentDocument();
    if (doc == null) {
        return;
    }

    if (doc.documentElement.lang !== language) {
        doc.documentElement.lang = language;
    }

    applyTranslations(doc);
}

// Applies and stores the choice, translating the page in place, then tells the listeners.
export function setLanguage(code: Language): void {
    if (!isLanguage(code)) {
        return;
    }

    const hasChanged = code !== language;
    language = code;
    formatLocale = undefined;
    try {
        (activeStorage ?? safeLocalStorage())?.setItem(LANGUAGE_STORAGE_KEY, code);
    } catch {
        // Private mode or blocked storage: the language still applies for this page.
    }

    applyToDocument();
    if (hasChanged) {
        for (const handler of handlers) {
            handler(code);
        }
    }
}

// For text drawn in code, e.g. a value formatted with format.ts, that a view draws again after a switch.
export function onLanguageChange(handler: (language: Language) => void): () => void {
    handlers.add(handler);

    return () => {
        handlers.delete(handler);
    };
}

// Missing keys are reported once each, e.g. to the debug log, once the logger exists.
export function setMissingKeyHandler(handler: MissingKeyHandler | undefined): void {
    missingKeyHandler = handler;
}

// Picks the stored or detected language, translates the page (index.html's own text included) and watches it
// for elements added with data-translations attributes. Returns the function that stops watching.
export function startTranslations(options: StartTranslationsOptions = {}): () => void {
    activeDocument = options.document ?? globalThis.document;
    activeStorage = options.storage ?? safeLocalStorage();
    activePreferred = options.preferredLanguages;
    language = readStoredLanguage(activeStorage) ?? detectLanguage(browserLanguages());
    formatLocale = undefined;
    applyToDocument();

    return activeDocument == null
        ? () => undefined
        : observeTranslations(activeDocument.documentElement, translateKey);
}
