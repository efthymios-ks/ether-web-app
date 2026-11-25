import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import el from './el.json';
import en from './en.json';
import { flattenCatalog, isPluralForms } from './translator.js';
import type { Catalog, PluralForms } from './translator.js';

// The two translation files hold the same keys, with the same placeholders, and plural forms for exactly the
// categories each language has; every key the code names exists.

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCANNED_DIRECTORIES = ['src/app', 'src/platform'];
const PLACEHOLDER = /\{(\w+)\}/g;

const CATALOGS: Readonly<Record<'en' | 'el', Catalog>> = { en: en as Catalog, el: el as Catalog };
const ENGLISH = flattenCatalog(CATALOGS.en);
const GREEK = flattenCatalog(CATALOGS.el);

function placeholders(entry: string | PluralForms): string[] {
    const templates = typeof entry === 'string' ? [entry] : Object.values(entry);
    const names = templates.flatMap(template => [...template.matchAll(PLACEHOLDER)].map(match => match[1] ?? ''));

    return [...new Set(names)].sort();
}

// Every object in the tree is either a section or plural forms: a section never has a key named after a
// plural category, so the two can't be confused.
function misshapenObjects(catalog: Catalog, prefix = ''): string[] {
    return Object.entries(catalog).flatMap(([name, value]) => {
        const path = `${prefix}${name}`;
        if (typeof value === 'string') {
            return value.trim() === '' ? [`${path} is empty`] : [];
        }

        if (isPluralForms(value)) {
            return [];
        }

        if ('other' in value || 'one' in value) {
            return [`${path} mixes plural forms with other keys`];
        }

        return misshapenObjects(value as Catalog, `${path}.`);
    });
}

async function listFilesAsync(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listFilesAsync(path)));
        } else if (/\.(ts|html)$/.test(entry.name)) {
            files.push(path);
        }
    }

    return files;
}

// Quoted strings that read as keys: a top-level section of en.json, then a dotted path.
async function keysNamedInCodeAsync(): Promise<Map<string, string>> {
    const sections = Object.keys(CATALOGS.en).join('|');
    const pattern = new RegExp(`['"\`]((?:${sections})\\.[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)*)['"\`]`, 'g');
    const found = new Map<string, string>();
    for (const directory of SCANNED_DIRECTORIES) {
        for (const file of await listFilesAsync(join(ROOT_DIRECTORY, directory))) {
            const text = await readFile(file, 'utf-8');
            for (const match of text.matchAll(pattern)) {
                found.set(match[1] ?? '', relative(ROOT_DIRECTORY, file).split(sep).join('/'));
            }
        }
    }

    return found;
}

describe('the translation files', () => {
    it('have exactly the same keys in English and Greek', () => {
        // Act
        const onlyEnglish = [...ENGLISH.keys()].filter(key => !GREEK.has(key));
        const onlyGreek = [...GREEK.keys()].filter(key => !ENGLISH.has(key));

        // Assert
        expect(ENGLISH.size).toBeGreaterThan(100);
        expect(onlyEnglish).toEqual([]);
        expect(onlyGreek).toEqual([]);
    });

    it('use the same placeholders for each key in both languages', () => {
        // Act
        const differing = [...ENGLISH].flatMap(([key, entry]) => {
            const greek = GREEK.get(key);
            if (greek == null) {
                return [];
            }

            const english = placeholders(entry).join(',');

            const greekPlaceholders = placeholders(greek).join(',');

            return english === greekPlaceholders ? [] : [`${key}: ${english} / ${greekPlaceholders}`];
        });

        // Assert
        expect(differing).toEqual([]);
    });

    it('give plural forms for exactly the categories each language has, and pick them by count', () => {
        // Arrange
        const languages = ['en', 'el'] as const;

        // Act
        const problems = languages.flatMap(language => {
            const categories = [...new Intl.PluralRules(language).resolvedOptions().pluralCategories].sort().join(',');
            const table = language === 'en' ? ENGLISH : GREEK;

            return [...table].flatMap(([key, entry]) => {
                if (typeof entry === 'string') {
                    return [];
                }

                const forms = Object.keys(entry).sort().join(',');
                const usesCount = placeholders(ENGLISH.get(key) ?? entry).includes('count');

                return forms === categories && usesCount ? [] : [`${language} ${key}: ${forms}`];
            });
        });

        // Assert
        expect(problems).toEqual([]);
    });

    it('hold only sections, templates and plural forms, none of them empty', () => {
        // Act & Assert
        expect(misshapenObjects(CATALOGS.en)).toEqual([]);
        expect(misshapenObjects(CATALOGS.el)).toEqual([]);
    });

    it('hold every key the code names, in the app, the platforms and index.html', async () => {
        // Act
        const named = await keysNamedInCodeAsync();
        const missing = [...named].filter(([key]) => !ENGLISH.has(key)).map(([key, file]) => `${key} (${file})`);

        // Assert
        expect(named.size).toBeGreaterThan(100);
        expect(missing).toEqual([]);
    });
});
