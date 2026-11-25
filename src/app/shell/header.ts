import { h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { Language, TranslationKey } from '../localization/translationTypes.js';
import { getLanguage, LANGUAGES, onLanguageChange, setLanguage } from '../localization/translations.js';
import { createChoiceMenu } from './choiceMenu.js';
import { THEME_MODES } from './themeController.js';
import type { ThemeController, ThemeMode } from './themeController.js';

// UI-12, §4.1: the brand, which always goes Home, and on the right Previous sessions, Language, Theme and Settings,
// each 44×44 px with a tooltip. Previous sessions opens the drawer; Language and Theme open a menu of their choices,
// the one in force shown on the button; Settings opens the Settings sheet at any time.
// The peer's name and health show once, in the session's peer bar, so the header has no peer pill.

export interface HeaderOptions {
    readonly theme: ThemeController;
    readonly onHome: () => void;
    readonly onHistory: () => void;
    readonly onSettings: () => void;
}

export interface Header {
    readonly element: HTMLElement;
    setHistoryOpen(isOpen: boolean): void;
    dispose(): void;
}

// English is British English, so it flies the Union Flag.
const LANGUAGE_FLAGS: Readonly<Record<Language, string>> = Object.freeze({
    en: ICONS.ukFlag,
    el: ICONS.greekFlag,
});

const THEME_LABELS: Readonly<Record<ThemeMode, TranslationKey>> = Object.freeze({
    light: 'shell.theme.light',
    dark: 'shell.theme.dark',
});

const THEME_ICONS: Readonly<Record<ThemeMode, string>> = Object.freeze({
    light: ICONS.sun,
    dark: ICONS.moon,
});

export function createHeader(options: HeaderOptions): Header {
    const { theme } = options;
    const historyButton = h('button', {
        class: 'icon-button',
        html: ICONS.history,
        dataset: { role: 'history-toggle' },
        translatedAttrs: {
            'aria-label': 'shell.header.previousSessions',
            'data-tooltip': 'shell.header.previousSessions',
        },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
        on: { click: () => options.onHistory() },
    });
    // Each language is named in its own words, the same in both languages.
    const languageMenu = createChoiceMenu<Language>({
        role: 'language',
        label: 'shell.language.label',
        buttonLabel: 'shell.language.current',
        choices: LANGUAGES.map(option => ({
            id: option.code,
            label: option.name,
            icon: LANGUAGE_FLAGS[option.code],
            lang: option.code,
        })),
        current: getLanguage,
        onChoose: setLanguage,
    });
    // Light or Dark; until one is chosen it checks the one the device uses (themeController.ts).
    const themeMenu = createChoiceMenu<ThemeMode>({
        role: 'theme',
        label: 'shell.theme.label',
        buttonLabel: 'shell.theme.current',
        choices: THEME_MODES.map(mode => ({
            id: mode,
            label: { key: THEME_LABELS[mode] },
            icon: THEME_ICONS[mode],
        })),
        current: () => theme.mode,
        onChoose: mode => theme.setMode(mode),
    });
    const settingsButton = h('button', {
        class: 'icon-button',
        html: ICONS.settings,
        dataset: { role: 'settings' },
        translatedAttrs: { 'aria-label': 'shell.header.settings', 'data-tooltip': 'shell.header.settings' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        on: { click: () => options.onSettings() },
    });
    const element = h('header', {
        class: 'app-header',
        children: [
            h('button', {
                class: 'brand',
                dataset: { role: 'home' },
                translatedAttrs: { 'aria-label': 'shell.header.home' },
                attrs: { type: 'button' },
                children: [h('span', { class: 'brand-mark', html: ICONS.brand }), h('span', { class: 'brand-name', text: 'Ether' })],
                on: { click: () => options.onHome() },
            }),
            h('div', {
                class: 'header-tools',
                children: [historyButton, languageMenu.element, themeMenu.element, settingsButton],
            }),
        ],
    });

    const unsubscribers = [
        onLanguageChange(() => languageMenu.update()),
        theme.onChange(() => themeMenu.update()),
    ];

    return {
        element,
        setHistoryOpen: isOpen => {
            historyButton.setAttribute('aria-expanded', String(isOpen));
        },
        dispose: () => {
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }

            languageMenu.dispose();
            themeMenu.dispose();
        },
    };
}
