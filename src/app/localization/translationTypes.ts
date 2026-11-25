import type en from './en.json';

// The shapes every translated text takes. Keys come from en.json, so a key that isn't there fails the type check;
// el.json has the same keys (translationFiles.test.ts).

export type Language = 'en' | 'el';

// A leaf of the translation files: a template, or its plural forms by Intl.PluralRules category.
type Leaf = string | { readonly other: string };

type KeyPaths<Tree> = {
    [Name in keyof Tree & string]: Tree[Name] extends Leaf ? Name : `${Name}.${KeyPaths<Tree[Name]>}`;
}[keyof Tree & string];

// "settings.title", "common.files", ...
export type TranslationKey = KeyPaths<typeof en>;

// A value formatted in the current language when the text is drawn, so a language switch formats it again:
// { size: bytes } "3.8 GB", { speed: bytesPerSecond } "2.0 MB/s", { time: epochMs } "14:05",
// { date: epochMs } "23 Nov 2026", { dateTime: epochMs } "23 Nov 2026, 14:05".
export type FormattedValue =
    | { readonly size: number }
    | { readonly speed: number }
    | { readonly time: number }
    | { readonly date: number }
    | { readonly dateTime: number };

// Several values joined the way the language lists things: "a, b and c", "α, β και γ".
export interface ListValue {
    readonly list: readonly TranslationValue[];
}

// What a placeholder takes: a string as is (names, codes, years), a number formatted for the language
// (a quantity; `count` also picks the plural form), a formatted value, a list, or another translation.
export type TranslationValue = string | number | FormattedValue | ListValue | Translation;

export type TranslationParams = Readonly<Record<string, TranslationValue>>;

export interface Translation {
    readonly key: TranslationKey;
    readonly params?: TranslationParams;
}

// What h()'s `translation` option and setTranslation take: a key, or a key with its values.
export type TranslationText = TranslationKey | Translation;

// What dialogs and toasts take: a translation, or a string shown as it is (a name, a library's error detail).
export type DisplayText = string | Translation;
