import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../core/logger.js';
import { createMemorySink } from '../../core/logSinks.js';
import { createDialogs } from '../dialogs.js';
import type { Dialogs } from '../dialogs.js';
import { t } from '../localization/translations.js';
import { createFakeAdminClient } from '../testing/adminFakes.js';
import type { FakeAdminClient, FakeAdminClientOptions } from '../testing/adminFakes.js';
import { createSettingsSheet } from './settingsSheet.js';
import type { SettingsSheet } from './settingsSheet.js';
import { readVisibility, visibilityLineText, visibilityRowText } from './visibilitySheet.js';

// The "Visible to" row of the Settings sheet and the choice it opens, on a fixed clock so the ten minutes can be
// stepped through.

const NOW = Date.parse('2026-11-28T12:00:00Z');
const MINUTE = 60_000;

interface Setup {
    readonly client: FakeAdminClient;
    readonly dialogs: Dialogs;
    readonly sheet: SettingsSheet;
}

let current: Setup | undefined;

function setup(options: FakeAdminClientOptions = {}): Setup {
    const client = createFakeAdminClient(options);
    const dialogs = createDialogs(document.body);
    const logger = createLogger({ sinks: [createMemorySink(100)] }).logger;
    const sheet = createSettingsSheet({ client, dialogs, logger, buildVersion: '0.1.0+test' });
    current = { client, dialogs, sheet };
    sheet.open();

    return current;
}

function visibilityRow(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-sheet="settings"] .settings-row[data-row="visibleTo"]');
}

function rowValue(): string | null | undefined {
    return visibilityRow()?.querySelector('.settings-value')?.textContent;
}

function changeButton(): HTMLButtonElement | null | undefined {
    return visibilityRow()?.querySelector<HTMLButtonElement>('[data-action="change-visibility"]');
}

function choiceSheet(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"][data-sheet="visibility"]');
}

function choice(id: string): HTMLButtonElement | null | undefined {
    return choiceSheet()?.querySelector<HTMLButtonElement>(`[data-choice="${id}"]`);
}

// The labels of the choices on offer, and which one is in force.
function choices(): { readonly shown: string[]; readonly current: string | undefined } {
    const buttons = [...(choiceSheet()?.querySelectorAll<HTMLButtonElement>('.choice-item') ?? [])];

    return {
        shown: buttons
            .filter(button => !button.hidden)
            .map(button => button.querySelector('.choice-label')?.textContent ?? ''),
        current: buttons.find(button => button.getAttribute('aria-pressed') === 'true')?.dataset.choice,
    };
}

async function pickAsync(id: string): Promise<void> {
    choice(id)?.click();
    await vi.advanceTimersByTimeAsync(0);
}

describe('the Visible to row', () => {
    afterEach(() => {
        current?.sheet.close();
        current?.dialogs.dispose();
        current = undefined;
        document.body.replaceChildren();
        vi.useRealTimers();
    });

    it('sits under Find nearby devices and says everyone nearby by default', () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });

        // Act
        setup();
        const rows = [...document.querySelectorAll<HTMLElement>('[data-sheet="settings"] .settings-row')];
        const order = rows.map(row => row.dataset.row);

        // Assert
        expect(order.indexOf('visibleTo')).toBe(order.indexOf('findNearbyDevices') + 1);
        expect(visibilityRow()?.querySelector('.settings-label')?.textContent).toBe('Visible to');
        expect(rowValue()).toBe('Everyone nearby');
        expect(changeButton()?.disabled).toBe(false);
        expect(changeButton()?.getAttribute('aria-describedby')).toBe('settings-visible-to-label settings-visible-to');
    });

    it('is disabled while Find nearby devices is off, and comes back with it', async () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const { client } = setup({ settings: { findNearbyDevices: false, visibleTo: 'paired' } });
        const whileOff = { disabled: changeButton()?.disabled, marked: visibilityRow()?.dataset.disabled };

        // Act
        await client.configureAsync({ findNearbyDevices: true });

        // Assert
        expect(whileOff).toEqual({ disabled: true, marked: 'true' });
        expect(changeButton()?.disabled).toBe(false);
        expect(visibilityRow()?.dataset.disabled).toBe('false');
        expect(rowValue()).toBe('Paired devices');
    });

    it('offers the three choices, without the ten minutes while it is everyone, and saves one at once', async () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const { client } = setup();
        changeButton()?.focus();

        // Act
        changeButton()?.click();
        const offered = choices();
        const isEveryoneFocused = document.activeElement === choice('everyone');
        await pickAsync('paired');

        // Assert
        expect(choiceSheet()).toBeNull();
        expect(offered).toEqual({ shown: ['Everyone nearby', 'Paired devices', 'No one'], current: 'everyone' });
        expect(isEveryoneFocused).toBe(true);
        expect(client.calls.configure.at(-1)).toEqual({ visibleTo: 'paired', visibleToEveryoneUntil: 0 });
        expect(client.settings.visibleTo).toBe('paired');
        expect(rowValue()).toBe('Paired devices');
        expect(document.activeElement).toBe(changeButton());
    });

    it('explains each choice in a full sentence', () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        setup({ settings: { visibleTo: 'none' } });

        // Act
        changeButton()?.click();
        const details = [...(choiceSheet()?.querySelectorAll('.choice-detail') ?? [])]
            .map(detail => detail.textContent);

        // Assert
        expect(choiceSheet()?.querySelector('.dialog-title')?.textContent).toBe('Visible to');
        expect(details).toEqual([
            'Anyone on the same Wi‑Fi who has Ether open.',
            'Only devices you have connected to before.',
            'You still see nearby devices and can connect to them.',
            'Then back to no one.',
        ]);
    });

    it('counts Everyone for 10 minutes down by the minute, then goes back to paired devices', async () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const { client } = setup({ settings: { visibleTo: 'paired' } });
        changeButton()?.click();
        const offered = choices();

        // Act
        await pickAsync('everyone-window');
        const atStart = rowValue();
        await vi.advanceTimersByTimeAsync(MINUTE);
        const aMinuteLater = rowValue();
        await vi.advanceTimersByTimeAsync(8 * MINUTE + 30_000);
        const inTheLastMinute = rowValue();
        await vi.advanceTimersByTimeAsync(30_000);

        // Assert
        expect(offered.shown).toEqual(['Everyone nearby', 'Paired devices', 'No one', 'Everyone for 10 minutes']);
        expect(client.calls.configure.at(-1)).toEqual({ visibleToEveryoneUntil: NOW + 10 * MINUTE });
        expect(client.settings.visibleTo).toBe('paired');
        expect(atStart).toBe('Everyone for 10 min, then paired devices');
        expect(aMinuteLater).toBe('Everyone for 9 min, then paired devices');
        expect(inTheLastMinute).toBe('Everyone for 1 min, then paired devices');
        expect(rowValue()).toBe('Paired devices');
    });

    it('marks the ten minutes while they run, with what is left, and ends them for another choice', async () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const { client } = setup({ settings: { visibleTo: 'none', visibleToEveryoneUntil: NOW + 4 * MINUTE } });
        changeButton()?.click();
        const whileRunning = {
            ...choices(),
            detail: choice('everyone-window')?.querySelector('.choice-detail')?.textContent,
        };
        await vi.advanceTimersByTimeAsync(MINUTE);
        const aMinuteLater = choice('everyone-window')?.querySelector('.choice-detail')?.textContent;

        // Act
        await pickAsync('none');

        // Assert
        expect(whileRunning).toMatchObject({ current: 'everyone-window', detail: '4 min left, then back to no one.' });
        expect(aMinuteLater).toBe('3 min left, then back to no one.');
        expect(client.settings.visibleToEveryoneUntil).toBe(0);
        expect(rowValue()).toBe('No one');
    });

    it('changes nothing when closed with Escape or its close button', async () => {
        // Arrange
        vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const { client } = setup({ settings: { visibleTo: 'paired' } });
        const before = client.calls.configure.length;

        // Act
        changeButton()?.click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const afterEscape = choiceSheet();
        changeButton()?.click();
        choiceSheet()?.querySelector<HTMLButtonElement>('[data-action="close"]')?.click();
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(afterEscape).toBeNull();
        expect(choiceSheet()).toBeNull();
        expect(client.calls.configure.length).toBe(before);
        expect(current?.sheet.isOpen).toBe(true);
    });
});

describe('visibility texts', () => {
    it.each([
        ['everyone', 0, 'Everyone nearby', ''],
        ['paired', 0, 'Paired devices', 'Visible to paired devices only'],
        ['none', 0, 'No one', 'Visible to no one'],
        ['paired', NOW + 9 * MINUTE + 1, 'Everyone for 10 min, then paired devices', 'Visible to everyone for 10 min'],
        ['none', NOW + 30_000, 'Everyone for 1 min, then no one', 'Visible to everyone for 1 min'],
        ['paired', NOW - 1, 'Paired devices', 'Visible to paired devices only'],
    ] as const)('words %s with a window to %s as the row and the line do', (visibleTo, until, rowText, lineText) => {
        // Arrange
        const settings = { ...createFakeAdminClient().settings, visibleTo, visibleToEveryoneUntil: until };
        const state = readVisibility(settings, NOW);

        // Act
        const line = visibilityLineText(state);

        // Assert
        expect(t(visibilityRowText(state))).toBe(rowText);
        expect(line == null ? '' : t(line)).toBe(lineText);
    });
});
