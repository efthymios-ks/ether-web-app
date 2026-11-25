import { describe, expect, it } from 'vitest';
import type { TranslationKey } from './translationTypes.js';
import { createTranslator, flattenCatalog, isPluralForms } from './translator.js';
import type { Catalog } from './translator.js';

const EN: Catalog = {
    greeting: 'Hello, {name}.',
    files: { one: '{count} file', other: '{count} files' },
    size: 'Size: {size}',
    speed: 'At {speed}',
    at: 'At {time}',
    tools: 'On: {tools}.',
    wait: 'Again in {wait}',
    minutes: '{minutes} min',
    onlyEnglish: 'Only in English',
    nested: { deeper: { leaf: 'Deep' } },
};

const EL: Catalog = {
    greeting: 'Γεια σας, {name}.',
    files: { one: '{count} αρχείο', other: '{count} αρχεία' },
    size: 'Μέγεθος: {size}',
    speed: 'Με {speed}',
    at: 'Στις {time}',
    tools: 'Ενεργά: {tools}.',
    wait: 'Ξανά σε {wait}',
    minutes: '{minutes} λεπ.',
    nested: { deeper: { leaf: 'Βαθιά' } },
};

// The test catalogs have keys of their own, outside the app's key type.
function key(name: string): TranslationKey {
    return name as TranslationKey;
}

function createTestTranslator(missing: string[] = []): ReturnType<typeof createTranslator> {
    return createTranslator({
        catalogs: { en: EN, el: EL },
        fallback: 'en',
        onMissing: (name, language) => missing.push(`${language}:${name}`),
    });
}

describe('createTranslator', () => {
    it('fills named placeholders in the language asked for', () => {
        // Arrange
        const translator = createTestTranslator();

        // Act
        const english = translator.translate('en', 'en-US', key('greeting'), { name: 'Pixel 8' });
        const greek = translator.translate('el', 'el', key('greeting'), { name: 'Pixel 8' });

        // Assert
        expect(english).toBe('Hello, Pixel 8.');
        expect(greek).toBe('Γεια σας, Pixel 8.');
    });

    it('picks the plural form by count, and formats the count for the language', () => {
        // Arrange
        const translator = createTestTranslator();

        // Act
        const forms = [
            translator.translate('en', 'en-US', key('files'), { count: 1 }),
            translator.translate('en', 'en-US', key('files'), { count: 1234 }),
            translator.translate('el', 'el', key('files'), { count: 1 }),
            translator.translate('el', 'el', key('files'), { count: 1234 }),
        ];

        // Assert
        expect(forms).toEqual(['1 file', '1,234 files', '1 αρχείο', '1.234 αρχεία']);
    });

    it('takes a key with its values as one object too', () => {
        // Arrange
        const translator = createTestTranslator();

        // Act
        const text = translator.translate('en', 'en-US', { key: key('files'), params: { count: 2 } });

        // Assert
        expect(text).toBe('2 files');
    });

    it('formats sizes, speeds and times in the language when drawn, Greek times on a 24-hour clock', () => {
        // Arrange
        const translator = createTestTranslator();
        const at = new Date(2026, 10, 23, 14, 5).getTime();

        // Act
        const englishSize = translator.translate('en', 'en-US', key('size'), { size: { size: 3_800_000_000 } });
        const greekSize = translator.translate('el', 'el', key('size'), { size: { size: 3_800_000_000 } });
        const englishSpeed = translator.translate('en', 'en-US', key('speed'), { speed: { speed: 28_000_000 } });
        const greekSpeed = translator.translate('el', 'el', key('speed'), { speed: { speed: 28_000_000 } });
        const britishTime = translator.translate('en', 'en-GB', key('at'), { time: { time: at } });
        const greekTime = translator.translate('el', 'el', key('at'), { time: { time: at } });

        // Assert
        expect(englishSize).toBe('Size: 3.8 GB');
        expect(greekSize).toBe('Μέγεθος: 3,8 GB');
        expect(englishSpeed).toBe('At 28.0 MB/s');
        expect(greekSpeed).toBe('Με 28,0 MB/s');
        expect(britishTime).toBe('At 14:05');
        // Greek clocks read 24-hour, never Intl's default 2:05 μ.μ.
        expect(greekTime).toContain('14:05');
    });

    it('translates a value that is a translation itself, and joins lists the way the language does', () => {
        // Arrange
        const translator = createTestTranslator();
        const wait = { key: key('minutes'), params: { minutes: 12 } };
        const tools = { list: ['a', 'b', 'c'] };

        // Act
        const english = [
            translator.translate('en', 'en-US', key('wait'), { wait }),
            translator.translate('en', 'en-US', key('tools'), { tools }),
        ];
        const greek = [
            translator.translate('el', 'el', key('wait'), { wait }),
            translator.translate('el', 'el', key('tools'), { tools }),
        ];

        // Assert
        expect(english).toEqual(['Again in 12 min', 'On: a, b, and c.']);
        expect(greek).toEqual(['Ξανά σε 12 λεπ.', 'Ενεργά: a, b και c.']);
    });

    it('falls back to English for a key Greek lacks, and reports it once', () => {
        // Arrange
        const missing: string[] = [];
        const translator = createTestTranslator(missing);

        // Act
        const first = translator.translate('el', 'el', key('onlyEnglish'));
        translator.translate('el', 'el', key('onlyEnglish'));

        // Assert
        expect(first).toBe('Only in English');
        expect(missing).toEqual(['el:onlyEnglish']);
    });

    it('shows a key no language has, and a value it lacks, as they are', () => {
        // Arrange
        const translator = createTestTranslator();

        // Act
        const unknown = translator.translate('en', 'en-US', key('nowhere.at.all'));
        const unfilled = translator.translate('en', 'en-US', key('greeting'));

        // Assert
        expect(unknown).toBe('nowhere.at.all');
        expect(unfilled).toBe('Hello, {name}.');
    });

    it('knows its keys by the English file', () => {
        // Arrange
        const translator = createTestTranslator();

        // Act & Assert
        expect(translator.hasKey('nested.deeper.leaf')).toBe(true);
        expect(translator.hasKey('nested.deeper')).toBe(false);
        expect(translator.hasKey('Hello, there.')).toBe(false);
    });
});

describe('flattenCatalog', () => {
    it('names every leaf by its path, plural forms kept whole', () => {
        // Act
        const entries = flattenCatalog(EN);

        // Assert
        expect(entries.get('nested.deeper.leaf')).toBe('Deep');
        expect(entries.get('files')).toEqual({ one: '{count} file', other: '{count} files' });
        expect(isPluralForms(EN.nested)).toBe(false);
    });
});
