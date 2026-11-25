import { afterEach, describe, expect, it } from 'vitest';
import { ICONS } from '../icons.js';
import { getLanguage, LANGUAGE_STORAGE_KEY, setLanguage } from '../localization/translations.js';
import { createHeader } from './header.js';
import type { Header } from './header.js';
import { createThemeController } from './themeController.js';
import type { ThemeController } from './themeController.js';

// The header's tools: Previous sessions, then the Language and Theme menus, then Settings (UI-12, LN-02).

interface Setup {
    readonly header: Header;
    readonly theme: ThemeController;
    readonly root: HTMLElement;
    button(role: string): HTMLButtonElement | null;
    menu(role: string): HTMLElement | null;
    items(role: string): HTMLButtonElement[];
}

let current: Setup | undefined;

function setup(): Setup {
    const storage = new Map<string, string>();
    const root = document.createElement('div');
    const theme = createThemeController({
        root,
        storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
        matchMedia: () => ({
            matches: false,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    });
    const header = createHeader({
        theme,
        onHome: () => undefined,
        onHistory: () => undefined,
        onSettings: () => undefined,
    });
    document.body.append(header.element);
    const button = (role: string): HTMLButtonElement | null => header.element
        .querySelector<HTMLButtonElement>(`.header-tools [data-role="${role}"]`);
    const menu = (role: string): HTMLElement | null => {
        const id = button(role)?.getAttribute('aria-controls') ?? '';

        return id === '' ? null : document.getElementById(id);
    };
    current = {
        header,
        theme,
        root,
        button,
        menu,
        items: role => [...(menu(role)?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])],
    };

    return current;
}

// Each row's words, and which one is marked as in force.
function rows(items: readonly HTMLButtonElement[]): { readonly labels: string[]; readonly checked: string[] } {
    return {
        labels: items.map(item => item.querySelector('.menu-label')?.textContent ?? ''),
        checked: items
            .filter(item => item.getAttribute('aria-checked') === 'true')
            .map(item => item.dataset.choice ?? ''),
    };
}

// An icon as the page serializes it once drawn.
function drawn(icon: string): string {
    const host = document.createElement('span');
    host.innerHTML = icon;

    return host.innerHTML;
}

function pressEscape(target: Element | null): void {
    target?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

describe('createHeader', () => {
    afterEach(() => {
        current?.header.dispose();
        current?.theme.dispose();
        current = undefined;
        setLanguage('en');
        localStorage.clear();
        document.body.replaceChildren();
    });

    it('puts Previous sessions, Language, Theme and Settings after the brand, each with its name', () => {
        // Act
        const { header } = setup();
        const tools = [...header.element.querySelectorAll<HTMLButtonElement>('.header-tools .icon-button')];

        // Assert
        expect(tools.map(tool => tool.dataset.role)).toEqual(['history-toggle', 'language', 'theme', 'settings']);
        expect(tools.map(tool => tool.getAttribute('aria-label')))
            .toEqual(['Previous sessions', 'Language: English', 'Theme: Light', 'Settings']);
        expect(tools.map(tool => tool.dataset.tooltip))
            .toEqual(['Previous sessions', 'Language: English', 'Theme: Light', 'Settings']);
        expect(tools.map(tool => tool.getAttribute('aria-haspopup'))).toEqual(['dialog', 'menu', 'menu', 'dialog']);
    });

    it('shows the language in force as its flag, and opens English and Ελληνικά with their flags', () => {
        // Arrange
        const { button, menu, items } = setup();
        const flagBefore = button('language')?.innerHTML;

        // Act
        button('language')?.click();
        const shown = rows(items('language'));

        // Assert
        expect(flagBefore).toBe(drawn(ICONS.ukFlag));
        expect(button('language')?.getAttribute('aria-expanded')).toBe('true');
        expect(menu('language')?.hidden).toBe(false);
        expect(menu('language')?.getAttribute('role')).toBe('menu');
        expect(menu('language')?.getAttribute('aria-label')).toBe('Language');
        expect(shown).toEqual({ labels: ['English', 'Ελληνικά'], checked: ['en'] });
        expect(items('language').map(item => item.querySelector('.menu-label')?.getAttribute('lang')))
            .toEqual(['en', 'el']);
        expect(items('language').map(item => item.querySelector('.menu-icon')?.innerHTML))
            .toEqual([drawn(ICONS.ukFlag), drawn(ICONS.greekFlag)]);
        expect(document.activeElement).toBe(items('language')[0]);
    });

    it('switches the language from its menu, then marks it, flies its flag and names it in Greek', () => {
        // Arrange
        const { button, menu, items } = setup();
        button('language')?.click();

        // Act
        items('language')[1]?.click();
        const afterChoice = { isHidden: menu('language')?.hidden, focus: document.activeElement };
        button('language')?.click();
        const shown = rows(items('language'));

        // Assert
        expect(getLanguage()).toBe('el');
        expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('el');
        expect(document.documentElement.lang).toBe('el');
        expect(afterChoice).toEqual({ isHidden: true, focus: button('language') });
        expect(button('language')?.innerHTML).toBe(drawn(ICONS.greekFlag));
        expect(button('language')?.getAttribute('aria-label')).toBe('Γλώσσα: Ελληνικά');
        expect(button('theme')?.getAttribute('aria-label')).toBe('Θέμα: Φωτεινό');
        expect(menu('language')?.getAttribute('aria-label')).toBe('Γλώσσα');
        expect(shown).toEqual({ labels: ['English', 'Ελληνικά'], checked: ['el'] });
    });

    it('shows the theme in force as its icon, the system’s until one is chosen, and offers Light and Dark', () => {
        // Arrange
        const { button, items } = setup();
        const iconBefore = button('theme')?.innerHTML;

        // Act
        button('theme')?.click();
        const shown = rows(items('theme'));

        // Assert
        expect(iconBefore).toBe(drawn(ICONS.sun));
        expect(shown).toEqual({ labels: ['Light', 'Dark'], checked: ['light'] });
        expect(items('theme').map(item => item.querySelector('.menu-icon')?.innerHTML))
            .toEqual([ICONS.sun, ICONS.moon].map(drawn));
        expect(document.activeElement).toBe(items('theme')[0]);
    });

    it('sets the theme from its menu through the theme controller, then marks it on the button (UI-12)', () => {
        // Arrange
        const { button, items, theme, root } = setup();
        button('theme')?.click();

        // Act
        items('theme').find(item => item.dataset.choice === 'dark')?.click();
        button('theme')?.click();
        const shown = rows(items('theme'));

        // Assert
        expect(theme.mode).toBe('dark');
        expect(root.dataset.theme).toBe('dark');
        expect(button('theme')?.innerHTML).toBe(drawn(ICONS.moon));
        expect(button('theme')?.getAttribute('aria-label')).toBe('Theme: Dark');
        expect(shown.checked).toEqual(['dark']);
        expect(document.activeElement).toBe(items('theme')[1]);
    });

    it('follows a theme or language chosen elsewhere, menu closed or open', () => {
        // Arrange
        const { button, items, theme } = setup();
        button('theme')?.click();

        // Act
        theme.setMode('dark');
        setLanguage('el');

        // Assert
        expect(rows(items('theme')).checked).toEqual(['dark']);
        expect(button('theme')?.innerHTML).toBe(drawn(ICONS.moon));
        expect(button('theme')?.getAttribute('aria-label')).toBe('Θέμα: Σκούρο');
        expect(button('language')?.innerHTML).toBe(drawn(ICONS.greekFlag));
    });

    it('closes either menu with Escape, choosing nothing, with the focus back on its button', () => {
        // Arrange
        const { button, menu, items, theme } = setup();
        const closed: Array<{ readonly role: string; readonly isHidden: boolean; readonly isFocused: boolean }> = [];

        // Act
        for (const role of ['language', 'theme']) {
            button(role)?.click();
            pressEscape(items(role)[1] ?? null);
            closed.push({
                role,
                isHidden: menu(role)?.hidden === true,
                isFocused: document.activeElement === button(role),
            });
        }

        // Assert
        expect(closed).toEqual([
            { role: 'language', isHidden: true, isFocused: true },
            { role: 'theme', isHidden: true, isFocused: true },
        ]);
        expect(button('language')?.getAttribute('aria-expanded')).toBe('false');
        expect(button('theme')?.getAttribute('aria-expanded')).toBe('false');
        expect(getLanguage()).toBe('en');
        expect(theme.mode).toBe('light');
    });
});
