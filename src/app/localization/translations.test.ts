import { afterEach, describe, expect, it } from 'vitest';
import { h, setText, setTranslatedAttribute, setTranslation } from '../dom.js';
import {
    detectLanguage,
    getFormatLocale,
    getLanguage,
    LANGUAGE_STORAGE_KEY,
    LANGUAGES,
    onLanguageChange,
    setLanguage,
    startTranslations,
    t,
    toDisplayString,
} from './translations.js';
import type { LanguageStorage } from './translations.js';

function createStorage(stored?: string): LanguageStorage & { readonly values: Map<string, string> } {
    const values = new Map<string, string>(stored == null ? [] : [[LANGUAGE_STORAGE_KEY, stored]]);

    return {
        values,
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => {
            values.set(key, value);
        },
    };
}

// Lets the MutationObserver deliver what it saw.
async function settleObserverAsync(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
}

describe('translations', () => {
    const stops: Array<() => void> = [];

    afterEach(() => {
        for (const stop of stops.splice(0)) {
            stop();
        }

        startTranslations({ storage: createStorage('en'), preferredLanguages: ['en-US'] })();
        document.body.replaceChildren();
        localStorage.clear();
    });

    it('names each language in its own words', () => {
        // Act & Assert
        expect(LANGUAGES.map(language => language.name)).toEqual(['English', 'Ελληνικά']);
    });

    it('detects Greek only when the browser’s first preferred language is Greek', () => {
        // Act & Assert
        expect(detectLanguage(['el-GR', 'en'])).toBe('el');
        expect(detectLanguage(['el'])).toBe('el');
        expect(detectLanguage(['en-GB', 'el'])).toBe('en');
        expect(detectLanguage(['de-DE'])).toBe('en');
        expect(detectLanguage([])).toBe('en');
    });

    it('starts in the stored language, otherwise the detected one, and sets <html lang>', () => {
        // Arrange
        const detected = createStorage();
        const stored = createStorage('en');

        // Act
        stops.push(startTranslations({ storage: detected, preferredLanguages: ['el-GR'] }));
        const fromBrowser = [getLanguage(), document.documentElement.lang];
        stops.push(startTranslations({ storage: stored, preferredLanguages: ['el-GR'] }));
        const fromStorage = [getLanguage(), document.documentElement.lang];

        // Assert
        expect(fromBrowser).toEqual(['el', 'el']);
        expect(fromStorage).toEqual(['en', 'en']);
        expect(detected.values.size).toBe(0);
    });

    it('ignores a stored value that is not a language', () => {
        // Act
        stops.push(startTranslations({ storage: createStorage('fr'), preferredLanguages: ['en-US'] }));

        // Assert
        expect(getLanguage()).toBe('en');
    });

    it('stores a choice under ether.language and tells the listeners once', () => {
        // Arrange
        const storage = createStorage();
        stops.push(startTranslations({ storage, preferredLanguages: ['en-US'] }));
        const heard: string[] = [];
        stops.push(onLanguageChange(language => heard.push(language)));

        // Act
        setLanguage('el');
        setLanguage('el');

        // Assert
        expect(storage.values.get(LANGUAGE_STORAGE_KEY)).toBe('el');
        expect(document.documentElement.lang).toBe('el');
        expect(heard).toEqual(['el']);
    });

    it('formats in the browser’s own variant of the language when it lists one', () => {
        // Act
        stops.push(startTranslations({ storage: createStorage('en'), preferredLanguages: ['el-GR', 'en-GB'] }));
        const english = getFormatLocale();
        setLanguage('el');
        const greek = getFormatLocale();

        // Assert
        expect(english).toBe('en-GB');
        expect(greek).toBe('el-GR');
    });

    it('translates index.html’s own text on start, and what is added with data attributes later', async () => {
        // Arrange
        document.body.innerHTML = '<p data-translations-key="shell.loading">Loading Ether…</p>';

        // Act
        stops.push(startTranslations({ storage: createStorage('el'), preferredLanguages: ['en-US'] }));
        const onStart = document.querySelector('p')?.textContent;
        const added = document.createElement('button');
        added.setAttribute('data-translations-key', 'common.cancel');
        added.setAttribute('data-translations-aria-label', 'common.close');
        document.body.append(added);
        await settleObserverAsync();
        const onAdd = [added.textContent, added.getAttribute('aria-label')];
        added.setAttribute('data-translations-key', 'common.save');
        await settleObserverAsync();

        // Assert
        expect(onStart).toBe('Φόρτωση του Ether…');
        expect(onAdd).toEqual(['Ακύρωση', 'Κλείσιμο']);
        expect(added.textContent).toBe('Αποθήκευση');
    });

    it('switches the page’s words in place: the same elements, the focus kept, nothing drawn again', () => {
        // Arrange
        stops.push(startTranslations({ storage: createStorage('en'), preferredLanguages: ['en-US'] }));
        const button = h('button', {
            translation: 'common.cancel',
            translatedAttrs: { 'aria-label': 'common.close', 'data-tooltip': 'common.close' },
        });
        const line = h('p', { translation: { key: 'home.connected.open', params: { name: 'Pixel 8' } } });
        const size = h('span', {
            translation: { key: 'settings.storage.used', params: { used: { size: 3_800_000_000 } } },
        });
        document.body.append(button, line, size);
        button.focus();
        const before = [...document.body.children];

        // Act
        setLanguage('el');
        const greek = [button.textContent, button.getAttribute('aria-label'), button.dataset.tooltip, line.textContent];
        const greekSize = size.textContent;
        setLanguage('en');

        // Assert
        expect(greek).toEqual(['Ακύρωση', 'Κλείσιμο', 'Κλείσιμο', 'Άνοιγμα της σύνδεσης με τη συσκευή Pixel 8']);
        expect(greekSize).toBe('3,8 GB σε χρήση');
        expect([...document.body.children]).toEqual(before);
        expect(document.activeElement).toBe(button);
        expect([button.textContent, line.textContent, size.textContent])
            .toEqual(['Cancel', 'Open session with Pixel 8', '3.8 GB used']);
    });

    it('writes live text only when it changes, and lets plain text stop following the language', () => {
        // Arrange
        const label = h('span', { translation: 'common.cancel' });
        document.body.append(label);
        const firstNode = label.firstChild;

        // Act
        setTranslation(label, 'common.cancel');
        const sameNode = label.firstChild === firstNode;
        setTranslatedAttribute(label, 'title', { key: 'home.identity.nameButton', params: { name: 'Swift Perseus' } });
        setText(label, 'Swift Perseus');
        setLanguage('el');

        // Assert
        expect(sameNode).toBe(true);
        expect(label.textContent).toBe('Swift Perseus');
        expect(label.title).toBe('Όνομα συσκευής: Swift Perseus, αλλάξτε το');
    });

    it('writes the keys and values as data attributes, one set of values for the text and the attributes', () => {
        // Act
        const button = h('button', {
            translation: { key: 'home.connected.open', params: { name: 'Pixel 8' } },
            translatedAttrs: { 'aria-label': { key: 'home.identity.nameButton', params: { name: 'Pixel 8' } } },
        });

        // Assert
        expect(button.getAttribute('data-translations-key')).toBe('home.connected.open');
        expect(button.getAttribute('data-translations-aria-label')).toBe('home.identity.nameButton');
        expect(JSON.parse(button.getAttribute('data-translations-params') ?? '{}')).toEqual({ name: 'Pixel 8' });
        expect(button.textContent).toBe('Open session with Pixel 8');
        expect(button.getAttribute('aria-label')).toBe('Device name: Pixel 8, change it');
    });

    it('shows a dialog’s string as it is unless it is a key', () => {
        // Act & Assert
        expect(toDisplayString('Pixel 8')).toBe('Pixel 8');
        expect(toDisplayString('common.cancel')).toBe('Cancel');
        expect(toDisplayString({ key: 'common.files', params: { count: 3 } })).toBe('3 files');
        expect(t('common.files', { count: 1 })).toBe('1 file');
    });
});
