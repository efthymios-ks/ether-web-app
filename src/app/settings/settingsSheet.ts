import type { Client, StorageInfo } from '../../client/clientTypes.js';
import type { Logger } from '../../core/logger.js';
import type { Settings } from '../../core/settings.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { Translation } from '../localization/translationTypes.js';
import type { LicenseEntry } from './licenses.js';
import { LICENSES_TITLE, openLicensesSheet } from './licensesSheet.js';
import {
    openVisibilitySheet,
    readVisibility,
    VISIBILITY_SHEET_TITLE,
    visibilityRowText,
    watchVisibility,
} from './visibilitySheet.js';

// The Settings sheet: the everyday settings only, one row each (AP-01). The device name and the PIN are set on Home,
// the theme and the language in the header; every other setting in src/core/settings.ts keeps its default and is
// changed in code.
// It opens from the header at any time and never interrupts pairing or a transfer. Rows update in place
// while it is open, so a choice made in a sheet over it, or the end of Everyone for 10 minutes, shows at once.

export interface SettingsSheetOptions {
    readonly client: Client;
    readonly dialogs: Dialogs;
    readonly logger: Logger;
    // Shown at the bottom, e.g. "0.1.0+a2d6bc91".
    readonly buildVersion: string;
    // DL-12: Clear all data also deletes the logs kept from the previous run.
    readonly clearSavedLogsAsync?: () => Promise<void>;
    // Clear all data is a reset: every session is gone, so the sheet closes and the app goes Home.
    readonly onAllDataCleared?: () => void;
    // Test seam for the Open-source licenses sheet; it reads licenses.json by default.
    readonly loadLicensesAsync?: () => Promise<readonly LicenseEntry[]>;
}

export interface SettingsSheet {
    readonly isOpen: boolean;
    open(): void;
    close(): void;
}

interface SettingsRow {
    readonly element: HTMLElement;
    // Brings the row up to date with the client and the storage use.
    update(): void;
    // Stops what the row started, e.g. a clock; called when the sheet closes.
    dispose?(): void;
}

interface RowContext extends SettingsSheetOptions {
    applyAsync(changes: Partial<Settings>): Promise<void>;
    readonly storage: StorageState;
    close(): void;
}

interface StorageState {
    // False until the first read finishes; info stays undefined when the browser can't tell.
    isRead: boolean;
    info: StorageInfo | undefined;
    refreshAsync(): Promise<void>;
}

type RowFactory = (context: RowContext) => SettingsRow;

// The rows, top to bottom.
const ROWS: readonly RowFactory[] = Object.freeze([
    switchRow('findNearbyDevices'),
    visibilityRow,
    switchRow('askBeforeReceiving'),
    switchRow('sounds'),
    storageRow,
]);

export function createSettingsSheet(options: SettingsSheetOptions): SettingsSheet {
    let handle: ModalHandle | undefined;
    let cleanUp: (() => void) | undefined;

    const finish = (): void => {
        cleanUp?.();
        cleanUp = undefined;
        handle = undefined;
    };

    const close = (): void => {
        const current = handle;
        finish();
        current?.close();
    };

    const open = (): void => {
        if (handle != null) {
            return;
        }

        const view = createSettingsView(options, close);
        cleanUp = view.dispose;
        handle = options.dialogs.openModal({
            title: { key: 'settings.title' },
            content: view.content,
            variant: 'sheet',
            onDismiss: finish,
        });
        handle.element.dataset.sheet = 'settings';
    };

    return {
        get isOpen() {
            return handle != null;
        },
        open,
        close,
    };
}

function createSettingsView(
    options: SettingsSheetOptions,
    close: () => void,
): { readonly content: DocumentFragment; dispose(): void } {
    const { client, dialogs, logger } = options;
    const rows: SettingsRow[] = [];
    const updateAll = (): void => {
        for (const row of rows) {
            row.update();
        }
    };

    const storage: StorageState = {
        isRead: false,
        info: undefined,
        refreshAsync: async () => {
            storage.info = await client.getStorageInfoAsync().catch(() => undefined);
            storage.isRead = true;
            updateAll();
        },
    };
    const applyAsync = async (changes: Partial<Settings>): Promise<void> => {
        try {
            await client.configureAsync(changes);
            logger.info('app', `settings changed: ${Object.keys(changes).join(', ')}`, () => ({ changes }));
        } catch (error) {
            logger.warn('app', 'settings change failed', error);
            dialogs.toast({ key: 'settings.saveFailed' }, { tone: 'fail' });
        }

        updateAll();
    };

    const context: RowContext = { ...options, applyAsync, storage, close };
    rows.push(...ROWS.map(factory => factory(context)));
    const closeButton = h('button', {
        class: 'icon-button sheet-close',
        html: ICONS.close,
        dataset: { action: 'close' },
        attrs: { type: 'button' },
        translatedAttrs: { 'aria-label': 'settings.close', 'data-tooltip': 'common.close' },
        on: { click: close },
    });
    const body = h('div', {
        class: 'settings-body',
        children: [
            h('div', { class: 'settings-list', children: rows.map(row => row.element) }),
            h('p', {
                class: 'settings-version',
                children: [
                    h('span', { translation: { key: 'settings.version', params: { version: options.buildVersion } } }),
                    ' · ',
                    h('button', {
                        class: 'settings-licenses',
                        translation: LICENSES_TITLE,
                        dataset: { action: 'licenses' },
                        attrs: { type: 'button' },
                        on: {
                            click: () => openLicensesSheet({
                                dialogs,
                                logger,
                                ...(options.loadLicensesAsync == null ? {} : { loadAsync: options.loadLicensesAsync }),
                            }),
                        },
                    }),
                ],
            }),
        ],
    });
    const content = document.createDocumentFragment();
    content.append(closeButton, body);

    const unsubscribe = client.on('settings', updateAll);
    updateAll();
    void storage.refreshAsync();

    return {
        content,
        dispose: () => {
            unsubscribe();
            for (const row of rows) {
                row.dispose?.();
            }
        },
    };
}

function rowText(label: HTMLElement, detail: HTMLElement): HTMLElement {
    return h('span', { class: 'settings-text', children: [label, detail] });
}

// An on/off setting: its label and help, and a switch. The whole row is the target.
function switchRow(key: 'findNearbyDevices' | 'askBeforeReceiving' | 'sounds'): RowFactory {
    return context => {
        const id = `settings-${key}`;
        const input = h('input', {
            class: 'switch',
            attrs: {
                'type': 'checkbox',
                'role': 'switch',
                'id': id,
                'aria-labelledby': `${id}-label`,
                'aria-describedby': `${id}-help`,
            },
            dataset: { setting: key },
        });
        input.addEventListener('change', () => void context.applyAsync({ [key]: input.checked } as Partial<Settings>));
        const element = h('label', {
            class: 'settings-row settings-row-switch',
            dataset: { row: key },
            children: [
                rowText(
                    h('span', {
                        class: 'settings-label',
                        translation: `settings.${key}.label`,
                        attrs: { id: `${id}-label` },
                    }),
                    h('span', {
                        class: 'settings-detail',
                        translation: `settings.${key}.help`,
                        attrs: { id: `${id}-help` },
                    }),
                ),
                input,
            ],
        });

        return {
            element,
            update: () => {
                const isOn = context.client.settings[key];
                if (input.checked !== isOn) {
                    input.checked = isOn;
                }
            },
        };
    };
}

// SP-13: who sees this device nearby, in words ("Paired devices", "Everyone for 9 min, then no one"), and
// Change, which opens the choice over this sheet. Nothing is announced while Find nearby devices is off,
// so the row waits, disabled, until it is on.
function visibilityRow(context: RowContext): SettingsRow {
    const { client, dialogs, logger } = context;
    const label = h('span', {
        class: 'settings-label',
        translation: VISIBILITY_SHEET_TITLE,
        attrs: { id: 'settings-visible-to-label' },
    });
    const value = h('span', { class: 'settings-detail settings-value', attrs: { id: 'settings-visible-to' } });
    const button = h('button', {
        class: 'button',
        translation: 'common.change',
        dataset: { action: 'change-visibility' },
        attrs: { 'type': 'button', 'aria-describedby': 'settings-visible-to-label settings-visible-to' },
        on: { click: () => openVisibilitySheet({ client, dialogs, logger }) },
    });
    const element = h('div', {
        class: 'settings-row',
        dataset: { row: 'visibleTo' },
        children: [rowText(label, value), button],
    });

    const update = (): void => {
        const isOff = !client.settings.findNearbyDevices;
        setTranslation(value, visibilityRowText(readVisibility(client.settings, Date.now())));
        if (button.disabled !== isOff) {
            button.disabled = isOff;
            element.dataset.disabled = String(isOff);
        }
    };

    return { element, update, dispose: watchVisibility(client, update) };
}

// "1.2 GB used · 21.0 GB free", read each time the sheet opens, and Clear all data… (§16.2).
// The sizes stay values, so a language switch formats them again.
export function storageText(info: StorageInfo | undefined): Translation {
    if (info?.usedBytes != null && info.freeBytes != null) {
        return {
            key: 'settings.storage.usedAndFree',
            params: { used: { size: info.usedBytes }, free: { size: info.freeBytes } },
        };
    }

    if (info?.usedBytes != null) {
        return { key: 'settings.storage.used', params: { used: { size: info.usedBytes } } };
    }

    if (info?.freeBytes != null) {
        return { key: 'settings.storage.free', params: { free: { size: info.freeBytes } } };
    }

    return { key: 'settings.storage.unknown' };
}

function storageRow(context: RowContext): SettingsRow {
    const { client, dialogs, logger, storage } = context;
    const usage = h('span', {
        class: 'settings-detail',
        translation: 'settings.storage.checking',
        attrs: { id: 'settings-storage-use' },
    });

    const clearAllAsync = async (): Promise<void> => {
        const isConfirmed = await dialogs.confirmAsync({
            title: { key: 'settings.storage.clearAllTitle' },
            message: { key: 'settings.storage.clearAllMessage' },
            confirmLabel: { key: 'settings.storage.clearAllConfirm' },
            danger: true,
        });
        if (!isConfirmed) {
            return;
        }

        try {
            await client.clearAllAsync();
            await context.clearSavedLogsAsync?.();
            logger.info('store', 'all data cleared');
            dialogs.toast({ key: 'settings.storage.cleared' }, { tone: 'ok' });
        } catch (error) {
            logger.warn('store', 'clearing failed', error);
            dialogs.toast({ key: 'settings.storage.clearFailed' }, { tone: 'fail' });
            await storage.refreshAsync();

            return;
        }

        context.close();
        context.onAllDataCleared?.();
    };

    const element = h('div', {
        class: 'settings-row',
        dataset: { row: 'storage' },
        children: [
            rowText(h('span', { class: 'settings-label', translation: 'settings.storage.label' }), usage),
            h('button', {
                class: 'button button-danger',
                translation: 'settings.storage.clearAll',
                dataset: { action: 'clear-all' },
                attrs: { 'type': 'button', 'aria-describedby': 'settings-storage-use' },
                on: { click: () => void clearAllAsync() },
            }),
        ],
    });

    return {
        element,
        update: () => setTranslation(usage, storage.isRead ? storageText(storage.info) : 'settings.storage.checking'),
    };
}
