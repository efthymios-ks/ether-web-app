import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../core/logger.js';
import { createMemorySink } from '../../core/logSinks.js';
import { createDialogs } from '../dialogs.js';
import type { Dialogs } from '../dialogs.js';
import { setLanguage, t } from '../localization/translations.js';
import { createFakeAdminClient } from '../testing/adminFakes.js';
import type { FakeAdminClient, FakeAdminClientOptions } from '../testing/adminFakes.js';
import { createSettingsSheet, storageText } from './settingsSheet.js';
import type { SettingsSheet } from './settingsSheet.js';

interface Setup {
    readonly client: FakeAdminClient;
    readonly dialogs: Dialogs;
    readonly sheet: SettingsSheet;
    readonly clearSavedLogsAsync: ReturnType<typeof vi.fn>;
    readonly onAllDataCleared: ReturnType<typeof vi.fn>;
    panel(): HTMLElement | null;
    row(name: string): HTMLElement | null;
}

let current: Setup | undefined;

async function settleAsync(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
}

function setup(options: { readonly client?: FakeAdminClientOptions } = {}): Setup {
    const client = createFakeAdminClient(options.client);
    const dialogs = createDialogs(document.body);
    const logger = createLogger({ sinks: [createMemorySink(100)] }).logger;
    const clearSavedLogsAsync = vi.fn(async () => undefined);
    const onAllDataCleared = vi.fn();
    const sheet = createSettingsSheet({
        client,
        dialogs,
        logger,
        buildVersion: '0.1.0+abcd1234',
        clearSavedLogsAsync,
        onAllDataCleared,
    });
    const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"][data-sheet="settings"]');
    current = {
        client,
        dialogs,
        sheet,
        clearSavedLogsAsync,
        onAllDataCleared,
        panel,
        row: name => panel()?.querySelector<HTMLElement>(`.settings-row[data-row="${name}"]`) ?? null,
    };

    return current;
}

function confirmDialog(): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
        .find(dialog => dialog.querySelector('[data-choice="confirm"]') != null);
}

describe('createSettingsSheet', () => {
    afterEach(() => {
        current?.sheet.close();
        current?.dialogs.dispose();
        current = undefined;
        setLanguage('en');
        localStorage.clear();
        document.body.replaceChildren();
    });

    it('shows the everyday settings only, in order, with the version at the bottom (§4.7)', async () => {
        // Arrange
        const { sheet, panel } = setup();

        // Act
        sheet.open();
        await settleAsync();
        const rows = [...(panel()?.querySelectorAll<HTMLElement>('.settings-row') ?? [])].map(row => row.dataset.row);
        const text = panel()?.textContent ?? '';

        // Assert
        expect(sheet.isOpen).toBe(true);
        expect(panel()?.querySelector('.dialog-title')?.textContent).toBe('Settings');
        expect(rows).toEqual(['findNearbyDevices', 'visibleTo', 'askBeforeReceiving', 'sounds', 'storage']);
        expect(panel()?.querySelector('.settings-version')?.textContent).toBe('Ether 0.1.0+abcd1234 · Open-source licenses');
        expect(panel()?.querySelector('.settings-licenses')?.tagName).toBe('BUTTON');
        for (const hidden of ['Advanced', 'This session', 'Device info', 'Reset all', 'log viewer', 'Page size']) {
            expect(text).not.toContain(hidden);
        }
    });

    it('leaves the device name and the PIN to Home, and the theme and the language to the header', () => {
        // Arrange
        const { sheet, panel } = setup({ client: { settings: { deviceName: 'Swift Perseus', pin: '2468' } } });

        // Act
        sheet.open();
        const text = panel()?.textContent ?? '';

        // Assert
        expect(text).not.toContain('Swift Perseus');
        expect(text).not.toContain('PIN');
        expect(text).not.toContain('Theme');
        expect(text).not.toContain('Language');
        expect(panel()?.querySelector('[data-action="rename"], [data-action="set-pin"], [data-theme], select'))
            .toBeNull();
    });

    it('asks before receiving by default and switches it off at once (SP-07)', async () => {
        // Arrange
        const { client, sheet, row } = setup();
        sheet.open();
        const input = row('askBeforeReceiving')?.querySelector<HTMLInputElement>('input[role="switch"]');
        const wasOn = input?.checked;

        // Act
        input?.click();
        await settleAsync();

        // Assert
        expect(wasOn).toBe(true);
        expect(client.calls.configure).toEqual([{ askBeforeReceiving: false }]);
        expect(client.settings.askBeforeReceiving).toBe(false);
        expect(input?.checked).toBe(false);
        expect(row('askBeforeReceiving')?.textContent).toContain('Review each batch before it arrives.');
    });

    it('turns Find nearby devices off and follows a change made elsewhere', async () => {
        // Arrange
        const { client, sheet, row } = setup();
        sheet.open();
        const input = row('findNearbyDevices')?.querySelector<HTMLInputElement>('input[role="switch"]');

        // Act
        input?.click();
        await settleAsync();
        const afterClick = input?.checked;
        await client.configureAsync({ findNearbyDevices: true });

        // Assert
        expect(afterClick).toBe(false);
        expect(client.calls.configure[0]).toEqual({ findNearbyDevices: false });
        expect(input?.checked).toBe(true);
        expect(input?.getAttribute('aria-labelledby')).toBe('settings-findNearbyDevices-label');
        expect(document.getElementById('settings-findNearbyDevices-label')?.textContent).toBe('Find nearby devices');
    });

    it('follows a language switch made elsewhere while open, in place: the same sheet and rows', async () => {
        // Arrange
        const { sheet, panel, row } = setup({ client: { storage: { usedBytes: 3_800_000_000, persisted: false } } });
        sheet.open();
        await settleAsync();
        const rows = [...(panel()?.querySelectorAll('.settings-row') ?? [])];

        // Act
        setLanguage('el');
        const greek = {
            title: panel()?.querySelector('.dialog-title')?.textContent,
            label: row('askBeforeReceiving')?.querySelector('.settings-label')?.textContent,
            storage: row('storage')?.querySelector('.settings-detail')?.textContent,
            change: row('visibleTo')?.querySelector('button')?.textContent,
            close: panel()?.querySelector('[data-action="close"]')?.getAttribute('aria-label'),
        };

        // Assert
        expect(greek).toEqual({
            title: 'Ρυθμίσεις',
            label: 'Ερώτηση πριν από τη λήψη',
            storage: '3,8 GB σε χρήση',
            change: 'Αλλαγή',
            close: 'Κλείσιμο ρυθμίσεων',
        });
        expect([...(panel()?.querySelectorAll('.settings-row') ?? [])]).toEqual(rows);
        expect(sheet.isOpen).toBe(true);
    });

    it('shows storage used and free', async () => {
        // Arrange
        const { sheet, row } = setup();

        // Act
        sheet.open();
        await settleAsync();

        // Assert
        expect(row('storage')?.querySelector('.settings-detail')?.textContent).toBe('1.3 GB used · 62.8 GB free');
    });

    it('clears all data and the saved logs only after a confirmation, then closes and goes Home', async () => {
        // Arrange
        const { client, sheet, row, clearSavedLogsAsync, onAllDataCleared } = setup();
        sheet.open();
        const clear = row('storage')?.querySelector<HTMLButtonElement>('[data-action="clear-all"]');

        // Act
        clear?.click();
        await settleAsync();
        const dialog = confirmDialog();
        const title = dialog?.querySelector('.dialog-title')?.textContent;
        dialog?.querySelector<HTMLButtonElement>('[data-choice="cancel"]')?.click();
        await settleAsync();
        const afterCancel = { cleared: client.calls.clearAllCount, isOpen: sheet.isOpen, home: onAllDataCleared.mock.calls.length };
        clear?.click();
        await settleAsync();
        confirmDialog()?.querySelector<HTMLButtonElement>('[data-choice="confirm"]')?.click();
        await settleAsync();

        // Assert
        expect(clear?.textContent).toBe('Clear all data…');
        expect(title).toBe('Clear all data?');
        expect(afterCancel).toEqual({ cleared: 0, isOpen: true, home: 0 });
        expect(client.calls.clearAllCount).toBe(1);
        expect(clearSavedLogsAsync).toHaveBeenCalledOnce();
        expect([...document.querySelectorAll('.toast')].map(toast => toast.textContent)).toContain('All data cleared.');
        expect(sheet.isOpen).toBe(false);
        expect(onAllDataCleared).toHaveBeenCalledOnce();
    });

    it('stays open and stays put when clearing fails', async () => {
        // Arrange
        const { sheet, row, onAllDataCleared } = setup({ client: { failClearAll: true } });
        sheet.open();

        // Act
        row('storage')?.querySelector<HTMLButtonElement>('[data-action="clear-all"]')?.click();
        await settleAsync();
        confirmDialog()?.querySelector<HTMLButtonElement>('[data-choice="confirm"]')?.click();
        await settleAsync();

        // Assert
        expect(sheet.isOpen).toBe(true);
        expect(onAllDataCleared).not.toHaveBeenCalled();
        expect([...document.querySelectorAll('.toast')].map(toast => toast.textContent)).toContain('Could not clear. Try again.');
    });

    it('closes from its close button and with Escape, giving the focus back', () => {
        // Arrange
        const { sheet, panel } = setup();
        const opener = document.createElement('button');
        document.body.append(opener);
        opener.focus();
        sheet.open();
        panel()?.querySelector<HTMLButtonElement>('.sheet-close')?.click();
        const afterClose = { isOpen: sheet.isOpen, focus: document.activeElement };
        sheet.open();

        // Act
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

        // Assert
        expect(afterClose).toEqual({ isOpen: false, focus: opener });
        expect(sheet.isOpen).toBe(false);
        expect(panel()).toBeNull();
        expect(document.activeElement).toBe(opener);
    });

    it('opens once, however often the button is pressed', () => {
        // Arrange
        const { sheet } = setup();

        // Act
        sheet.open();
        sheet.open();

        // Assert
        expect(document.querySelectorAll('[data-sheet="settings"]')).toHaveLength(1);
    });
});

describe('storageText', () => {
    it('reads used and free, whichever the browser tells', () => {
        // Act & Assert
        expect(t(storageText({ usedBytes: 1_200_000_000, freeBytes: 21_000_000_000, persisted: false })))
            .toBe('1.2 GB used · 21.0 GB free');
        expect(t(storageText({ usedBytes: 5_000_000, persisted: false }))).toBe('5.0 MB used');
        expect(t(storageText(undefined))).toBe('Use not known');
    });
});
