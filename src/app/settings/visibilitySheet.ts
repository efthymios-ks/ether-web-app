import type { Client } from '../../client/clientTypes.js';
import type { Logger } from '../../core/logger.js';
import type { Settings } from '../../core/settings.js';
import { everyoneWindowEnd, startEveryoneWindow, VISIBILITIES } from '../../core/visibility.js';
import type { Visibility } from '../../core/visibility.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey, TranslationText } from '../localization/translationTypes.js';

// "Visible to" (SP-13): who sees this device in their Nearby list. Everyone nearby, Paired devices or No one,
// and, while it is not Everyone, Everyone for 10 minutes, after which the choice counts again as it stands.
// One sheet holds the choice; it opens from the Settings row and from Home's line under the identity.
// A choice applies at once and closes the sheet. The texts of the row and the line live here too, with the clock
// that keeps their minutes right.

export interface VisibilitySheetOptions {
    readonly client: Client;
    readonly dialogs: Dialogs;
    readonly logger: Logger;
    // After a choice closed the sheet, e.g. to put the focus somewhere when what opened it is gone.
    readonly onClosed?: () => void;
}

// Who sees the device right now, as the row and the line word it.
export interface VisibilityState {
    // The setting, which counts whenever no window runs.
    readonly visibleTo: Visibility;
    // Whole minutes of "Everyone for 10 minutes" left, rounded up; undefined while no window runs.
    readonly minutesLeft: number | undefined;
}

type QuietVisibility = Exclude<Visibility, 'everyone'>;

const MINUTE_MS = 60_000;
const WINDOW_CHOICE = 'everyone-window';

export const VISIBILITY_SHEET_TITLE: TranslationKey = 'settings.visibleTo.label';
export const WINDOW_LABEL: TranslationKey = 'settings.visibleTo.window';

const CHOICE_LABELS: Readonly<Record<Visibility, TranslationKey>> = Object.freeze({
    everyone: 'settings.visibleTo.everyone',
    paired: 'settings.visibleTo.paired',
    none: 'settings.visibleTo.none',
});

const CHOICE_DETAILS: Readonly<Record<Visibility, TranslationKey>> = Object.freeze({
    everyone: 'settings.visibleTo.everyoneDetail',
    paired: 'settings.visibleTo.pairedDetail',
    none: 'settings.visibleTo.noneDetail',
});

const WINDOW_DETAILS: Readonly<Record<QuietVisibility, TranslationKey>> = Object.freeze({
    paired: 'settings.visibleTo.windowThenPaired',
    none: 'settings.visibleTo.windowThenNone',
});

// "9 min left, then back to paired devices."
const WINDOW_RUNNING_DETAILS: Readonly<Record<QuietVisibility, TranslationKey>> = Object.freeze({
    paired: 'settings.visibleTo.windowLeftThenPaired',
    none: 'settings.visibleTo.windowLeftThenNone',
});

// "Everyone for 9 min, then paired devices"
const WINDOW_ROW_TEXTS: Readonly<Record<QuietVisibility, TranslationKey>> = Object.freeze({
    paired: 'settings.visibleTo.windowRowPaired',
    none: 'settings.visibleTo.windowRowNone',
});

const LINE_TEXTS: Readonly<Record<QuietVisibility, TranslationKey>> = Object.freeze({
    paired: 'home.visibility.paired',
    none: 'home.visibility.none',
});

export function readVisibility(settings: Settings, now: number): VisibilityState {
    const end = everyoneWindowEnd(settings, now);

    return {
        visibleTo: settings.visibleTo,
        minutesLeft: end == null ? undefined : Math.max(1, Math.ceil((end - now) / MINUTE_MS)),
    };
}

// The Settings row: "Paired devices", or "Everyone for 9 min, then paired devices" while the window runs.
export function visibilityRowText(state: VisibilityState): TranslationText {
    if (state.minutesLeft == null || state.visibleTo === 'everyone') {
        return CHOICE_LABELS[state.visibleTo];
    }

    return { key: WINDOW_ROW_TEXTS[state.visibleTo], params: { minutes: state.minutesLeft } };
}

// Home's line: "Visible to paired devices only", or "Visible to everyone for 9 min" while the window runs;
// none while the device is simply visible to everyone, which needs no line.
export function visibilityLineText(state: VisibilityState): TranslationText | undefined {
    if (state.visibleTo === 'everyone') {
        return undefined;
    }

    return state.minutesLeft == null
        ? LINE_TEXTS[state.visibleTo]
        : { key: 'home.visibility.window', params: { minutes: state.minutesLeft } };
}

// Calls `onChange` whenever what readVisibility says may have changed: the settings changed, a minute of the
// window passed, the window ended, or the page came back to the front (timers sleep while it is hidden).
// Returns the function that stops it.
export function watchVisibility(client: Client, onChange: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (): void => {
        clearTimeout(timer);
        timer = undefined;
        const end = everyoneWindowEnd(client.settings, Date.now());
        if (end == null) {
            return;
        }

        // The next time the minutes shown change; within the last minute, that is the end of the window.
        const leftMs = end - Date.now();
        timer = setTimeout(refresh, leftMs % MINUTE_MS || MINUTE_MS);
    };

    const refresh = (): void => {
        schedule();
        onChange();
    };

    const onVisible = (): void => {
        if (document.visibilityState === 'visible') {
            refresh();
        }
    };

    const unsubscribe = client.on('settings', refresh);
    document.addEventListener('visibilitychange', onVisible);
    schedule();

    return () => {
        clearTimeout(timer);
        unsubscribe();
        document.removeEventListener('visibilitychange', onVisible);
    };
}

interface ChoiceRow {
    readonly button: HTMLButtonElement;
    readonly mark: HTMLElement;
    readonly detail: HTMLElement;
}

function createChoiceRow(choice: string, label: TranslationKey, onPick: () => void): ChoiceRow {
    const mark = h('span', { class: 'choice-mark', attrs: { 'aria-hidden': 'true' } });
    const detail = h('span', { class: 'choice-detail' });
    const button = h('button', {
        class: 'menu-item choice-item',
        dataset: { choice },
        attrs: { 'type': 'button', 'aria-pressed': 'false' },
        children: [
            mark,
            h('span', {
                class: 'choice-text',
                children: [h('span', { class: 'choice-label', translation: label }), detail],
            }),
        ],
        on: { click: onPick },
    });

    return { button, mark, detail };
}

// The row of the choice in force carries a check mark and says so to screen readers.
function setCurrent(row: ChoiceRow, isCurrent: boolean): void {
    const pressed = String(isCurrent);
    if (row.button.getAttribute('aria-pressed') !== pressed) {
        row.button.setAttribute('aria-pressed', pressed);
        row.mark.innerHTML = isCurrent ? ICONS.check : '';
    }
}

export function openVisibilitySheet(options: VisibilitySheetOptions): ModalHandle {
    const { client, dialogs, logger } = options;
    let handle: ModalHandle | undefined;
    let isSaving = false;
    let stopWatching: (() => void) | undefined;

    const finish = (): void => {
        stopWatching?.();
        stopWatching = undefined;
    };

    const applyAsync = async (changes: Partial<Settings>): Promise<void> => {
        if (isSaving) {
            return;
        }

        isSaving = true;
        try {
            await client.configureAsync(changes);
            logger.info('app', 'visibility changed', () => ({ changes }));
            finish();
            handle?.close();
            options.onClosed?.();
        } catch (error) {
            logger.warn('app', 'visibility not saved', error);
            dialogs.toast({ key: 'settings.saveFailed' }, { tone: 'fail' });
        } finally {
            isSaving = false;
        }
    };

    // A choice also ends a window that runs, so "Paired devices" during the ten minutes hides the device at once.
    const rows = VISIBILITIES.map(visibility => {
        const row = createChoiceRow(
            visibility,
            CHOICE_LABELS[visibility],
            () => void applyAsync({ visibleTo: visibility, visibleToEveryoneUntil: 0 }),
        );
        setTranslation(row.detail, CHOICE_DETAILS[visibility]);

        return { visibility, row };
    });
    const windowRow = createChoiceRow(
        WINDOW_CHOICE,
        WINDOW_LABEL,
        () => void applyAsync({ visibleToEveryoneUntil: startEveryoneWindow(Date.now()) }),
    );

    const update = (): void => {
        const state = readVisibility(client.settings, Date.now());
        const isWindowRunning = state.minutesLeft != null;
        for (const { visibility, row } of rows) {
            setCurrent(row, visibility === state.visibleTo && !isWindowRunning);
        }

        setCurrent(windowRow, isWindowRunning);
        if (windowRow.button.hidden !== (state.visibleTo === 'everyone')) {
            windowRow.button.hidden = state.visibleTo === 'everyone';
        }

        if (state.visibleTo !== 'everyone') {
            setTranslation(windowRow.detail, state.minutesLeft == null
                ? WINDOW_DETAILS[state.visibleTo]
                : { key: WINDOW_RUNNING_DETAILS[state.visibleTo], params: { count: state.minutesLeft } });
        }
    };

    update();
    const buttons = [...rows.map(item => item.row.button), windowRow.button];
    const content = document.createDocumentFragment();
    content.append(
        h('button', {
            class: 'icon-button sheet-close',
            html: ICONS.close,
            dataset: { action: 'close' },
            attrs: { type: 'button' },
            translatedAttrs: { 'aria-label': 'common.close', 'data-tooltip': 'common.close' },
            on: {
                click: () => {
                    finish();
                    handle?.close();
                },
            },
        }),
        h('div', {
            class: 'dialog-body',
            children: [
                h('p', { class: 'dialog-message', translation: 'settings.visibleTo.help' }),
                h('div', {
                    class: 'menu-list choice-list',
                    attrs: { role: 'group' },
                    translatedAttrs: { 'aria-label': VISIBILITY_SHEET_TITLE },
                    children: buttons,
                }),
            ],
        }),
    );

    stopWatching = watchVisibility(client, update);
    handle = dialogs.openModal({
        title: { key: VISIBILITY_SHEET_TITLE },
        content,
        variant: 'sheet',
        onDismiss: finish,
        initialFocus: buttons.find(button => button.getAttribute('aria-pressed') === 'true') ?? buttons[0],
    });
    handle.element.dataset.sheet = 'visibility';

    return handle;
}
