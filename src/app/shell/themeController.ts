// UI-12: Light or Dark, chosen from the header's Theme menu, stored per device and applied as data-theme on <html>.
// Until the user chooses, the theme follows prefers-color-scheme, also when it changes while the page is open.

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ether.theme';
export const THEME_MODES: readonly ThemeMode[] = Object.freeze(['light', 'dark']);
const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

export interface ThemeStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export interface ThemeControllerOptions {
    readonly root?: HTMLElement;
    readonly storage?: ThemeStorage;
    readonly matchMedia?: (query: string) => MediaQueryList;
}

export interface ThemeController {
    // The theme on screen: the one chosen, or the system's until then.
    readonly mode: ThemeMode;
    // Applies and stores the choice, which then holds whatever the system setting is.
    setMode(mode: ThemeMode): void;
    // Called whenever the theme is applied, with the theme on screen.
    onChange(handler: (mode: ThemeMode) => void): () => void;
    dispose(): void;
}

export function createThemeController(options: ThemeControllerOptions = {}): ThemeController {
    const root = options.root ?? document.documentElement;
    const storage = options.storage ?? safeLocalStorage();
    const systemDark = (options.matchMedia ?? defaultMatchMedia())?.(SYSTEM_DARK_QUERY);
    const handlers = new Set<(mode: ThemeMode) => void>();
    let chosen = readStoredMode(storage);

    const currentMode = (): ThemeMode => chosen ?? (systemDark?.matches === true ? 'dark' : 'light');

    const apply = (): void => {
        const mode = currentMode();
        root.dataset.theme = mode;
        delete root.dataset.themePending;
        for (const handler of handlers) {
            handler(mode);
        }
    };

    const onSystemChange = (): void => {
        if (chosen === undefined) {
            apply();
        }
    };

    const setMode = (mode: ThemeMode): void => {
        chosen = mode;
        try {
            storage?.setItem(THEME_STORAGE_KEY, mode);
        } catch {
            // Private mode or blocked storage: the theme still applies for this page.
        }

        apply();
    };

    systemDark?.addEventListener?.('change', onSystemChange);
    apply();

    return {
        get mode() {
            return currentMode();
        },
        setMode,
        onChange: handler => {
            handlers.add(handler);

            return () => {
                handlers.delete(handler);
            };
        },
        dispose: () => {
            handlers.clear();
            systemDark?.removeEventListener?.('change', onSystemChange);
        },
    };
}

// Anything stored other than light or dark counts as no choice, "system" from before included.
function readStoredMode(storage: ThemeStorage | undefined): ThemeMode | undefined {
    try {
        const stored = storage?.getItem(THEME_STORAGE_KEY);

        return THEME_MODES.find(mode => mode === stored);
    } catch {
        return undefined;
    }
}

function safeLocalStorage(): ThemeStorage | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined;
    }
}

function defaultMatchMedia(): ((query: string) => MediaQueryList) | undefined {
    return typeof globalThis.matchMedia === 'function' ? query => globalThis.matchMedia(query) : undefined;
}
