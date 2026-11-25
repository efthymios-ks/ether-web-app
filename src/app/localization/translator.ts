import type { TranslationParams, TranslationText, TranslationValue, Language } from './translationTypes.js';
import { formatNumberIn, formatValueIn, isFormattedValue } from './valueFormats.js';

// Turns a key and its values into the text of one language. Templates name their placeholders, "{name}"; plural
// leaves hold one template per Intl.PluralRules category, picked by the `count` value. A key the language lacks
// falls back to the fallback language, and a key no language has shows as itself, so a test sees it at once.

export type PluralForms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> & { readonly other: string };

export interface Catalog {
    readonly [name: string]: string | PluralForms | Catalog;
}

export const PLURAL_CATEGORIES: readonly Intl.LDMLPluralRule[] = Object.freeze([
    'zero',
    'one',
    'two',
    'few',
    'many',
    'other',
]);

export interface TranslatorOptions {
    readonly catalogs: Readonly<Record<Language, Catalog>>;
    readonly fallback: Language;
    // Called the first time a language lacks a key.
    readonly onMissing?: (key: string, language: Language) => void;
}

export interface Translator {
    // `locale` formats numbers and dates, e.g. "en-GB" for English on a British browser.
    translate(language: Language, locale: string, text: TranslationText, params?: TranslationParams): string;
    hasKey(key: string): boolean;
}

type Entry = string | PluralForms;

const PLACEHOLDER = /\{(\w+)\}/g;

// A plural leaf is an object whose names are all plural categories, `other` among them.
export function isPluralForms(value: unknown): value is PluralForms {
    if (value == null || typeof value !== 'object') {
        return false;
    }

    const names = Object.keys(value);

    return names.includes('other')
        && names.every(name => PLURAL_CATEGORIES.includes(name as Intl.LDMLPluralRule))
        && Object.values(value).every(form => typeof form === 'string');
}

// "settings.title" → its template, for every leaf of the tree.
export function flattenCatalog(catalog: Catalog, prefix = ''): Map<string, Entry> {
    const entries = new Map<string, Entry>();
    for (const [name, value] of Object.entries(catalog)) {
        const key = `${prefix}${name}`;
        if (typeof value === 'string' || isPluralForms(value)) {
            entries.set(key, value);
        } else {
            for (const [childKey, childValue] of flattenCatalog(value as Catalog, `${key}.`)) {
                entries.set(childKey, childValue);
            }
        }
    }

    return entries;
}

export function createTranslator(options: TranslatorOptions): Translator {
    const languages = Object.keys(options.catalogs) as Language[];
    const tables = new Map(languages.map(language => [language, flattenCatalog(options.catalogs[language])]));
    const pluralRules = new Map<string, Intl.PluralRules>();
    const reported = new Set<string>();

    const lookup = (language: Language, key: string): Entry | undefined => {
        const entry = tables.get(language)?.get(key);
        if (entry != null || language === options.fallback) {
            return entry ?? tables.get(options.fallback)?.get(key);
        }

        const marker = `${language}:${key}`;
        if (!reported.has(marker)) {
            reported.add(marker);
            options.onMissing?.(key, language);
        }

        return tables.get(options.fallback)?.get(key);
    };

    const rulesFor = (locale: string): Intl.PluralRules => {
        let rules = pluralRules.get(locale);
        if (rules == null) {
            rules = new Intl.PluralRules(locale);
            pluralRules.set(locale, rules);
        }

        return rules;
    };

    const translate = (
        language: Language,
        locale: string,
        text: TranslationText,
        params?: TranslationParams,
    ): string => {
        const key = typeof text === 'string' ? text : text.key;
        const values = typeof text === 'string' ? params : { ...text.params, ...params };
        const entry = lookup(language, key);
        if (entry == null) {
            return key;
        }

        const formatValue = (value: TranslationValue): string => {
            if (typeof value === 'string') {
                return value;
            }

            if (typeof value === 'number') {
                return formatNumberIn(locale, value);
            }

            if ('key' in value) {
                return translate(language, locale, value);
            }

            if ('list' in value) {
                return new Intl.ListFormat(locale, { type: 'conjunction' }).format(value.list.map(formatValue));
            }

            return isFormattedValue(value) ? formatValueIn(locale, value) : '';
        };

        const count = values?.count;
        const template = typeof entry === 'string'
            ? entry
            : entry[rulesFor(locale).select(typeof count === 'number' ? count : Number.NaN)] ?? entry.other;

        return template.replace(PLACEHOLDER, (placeholder, name: string) => {
            const value = values?.[name];

            return value == null ? placeholder : formatValue(value);
        });
    };

    return {
        translate,
        hasKey: key => tables.get(options.fallback)?.has(key) === true,
    };
}
