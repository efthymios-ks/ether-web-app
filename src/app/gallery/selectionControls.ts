import type { AppContext } from '../appContext.js';
import { h, setTranslatedAttribute, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey, TranslationText } from '../localization/translationTypes.js';
import type { Selection } from './gallerySelection.js';
import type { FilesGroupBy } from './viewSheet.js';

// GL-03, the same in every view of the session's list: the toolbar's Select icon turns selecting on and off,
// headers offer Select day ↔ Unselect day (or month, year) while selecting, and the sticky bar's first line reads
// "✕ · N selected · Select all · Range". Only received files can be picked: Select all says "Select all received"
// while sent files show too, and the headers and ranges take received files only. Range (tap the first and the
// last) and Shift-click give the range the first item's new state. A group's name is drawn in the current
// language, so `sync` brings the group buttons up to date after a switch.

export interface SelectionControlsOptions {
    readonly context: AppContext;
    readonly selection: Selection;
    // The items on screen that can be picked, in order, under the current search and filter.
    readonly orderedIds: () => readonly string[];
    // Whether sent files show beside the received ones, so Select all says which it takes.
    readonly isMixed: () => boolean;
    // The selected items Download ZIP takes.
    readonly zippableIds: () => readonly string[];
    readonly onSelectingChange: (isSelecting: boolean) => void;
    readonly onZip: () => void;
    // What a group header selects ('day', 'month' or 'year'), and the header's name for a group key.
    readonly groupNoun: () => FilesGroupBy;
    readonly groupLabel: (key: string) => string;
}

export interface SelectionControls {
    readonly isSelecting: boolean;
    // The toolbar's Select toggle.
    readonly selectButton: HTMLButtonElement;
    // The bar's ✕, which ends selecting.
    readonly close: HTMLButtonElement;
    readonly selectAll: HTMLButtonElement;
    readonly range: HTMLButtonElement;
    readonly count: HTMLElement;
    readonly zip: HTMLButtonElement;
    setSelecting(isOn: boolean): void;
    // A tap or click on an item: a range after Shift or after Range's first tap, otherwise a toggle.
    pick(fileId: string, isShift: boolean): void;
    // A group header's Select day ↔ Unselect day (or month, year), shown while selecting.
    groupButton(key: string, ids: readonly string[]): HTMLButtonElement;
    // Brings the labels, the count and the group buttons in `root` up to date.
    sync(root: ParentNode, idsByGroup: ReadonlyMap<string, readonly string[]>): void;
}

interface GroupLabels {
    readonly select: TranslationKey;
    readonly unselect: TranslationKey;
}

interface SelectAllLabels {
    readonly select: TranslationKey;
    readonly unselect: TranslationKey;
    readonly selectLabel: TranslationKey;
    readonly unselectLabel: TranslationKey;
}

// Select all's words: plain while only received files show, "received" while sent files show beside them.
const SELECT_ALL_LABELS: Readonly<Record<'plain' | 'mixed', SelectAllLabels>> = Object.freeze({
    plain: {
        select: 'lists.selection.selectAll',
        unselect: 'lists.selection.unselectAll',
        selectLabel: 'lists.selection.selectAllLabel',
        unselectLabel: 'lists.selection.unselectAllLabel',
    },
    mixed: {
        select: 'lists.selection.selectAllReceived',
        unselect: 'lists.selection.unselectAllReceived',
        selectLabel: 'lists.selection.selectAllReceivedLabel',
        unselectLabel: 'lists.selection.unselectAllReceivedLabel',
    },
});

// The words of a group header's button, by what the headers group.
const GROUP_LABELS: Readonly<Record<FilesGroupBy, GroupLabels>> = Object.freeze({
    day: { select: 'lists.groups.selectDay', unselect: 'lists.groups.unselectDay' },
    month: { select: 'lists.groups.selectMonth', unselect: 'lists.groups.unselectMonth' },
    year: { select: 'lists.groups.selectYear', unselect: 'lists.groups.unselectYear' },
});

export function isAllSelected(selection: Selection, ids: readonly string[]): boolean {
    return ids.length > 0 && ids.every(id => selection.has(id));
}

// Words for screen readers that the icons or a shorter label stand for on screen.
export function hiddenText(text: TranslationText): HTMLElement {
    return h('span', { class: 'files-sr-only', translation: text });
}

export function createSelectionControls(options: SelectionControlsOptions): SelectionControls {
    const { selection } = options;
    let isSelecting = false;
    let isRangeMode = false;
    // Range by taps: the first tap sets the anchor, the second applies its state to the range.
    let hasRangeStart = false;

    const setRangeMode = (isOn: boolean): void => {
        isRangeMode = isOn;
        hasRangeStart = false;
        range.setAttribute('aria-pressed', String(isOn));
    };

    const setSelecting = (isOn: boolean): void => {
        isSelecting = isOn;
        selectButton.setAttribute('aria-pressed', String(isOn));
        if (!isOn) {
            selection.clear();
            setRangeMode(false);
        }

        options.onSelectingChange(isOn);
    };

    const selectButton = h('button', {
        class: 'icon-button files-tool',
        dataset: { action: 'select' },
        translatedAttrs: { 'data-tooltip': 'lists.select' },
        attrs: { 'type': 'button', 'aria-pressed': 'false' },
        children: [h('span', { class: 'button-icon', html: ICONS.select }), hiddenText('lists.select')],
        on: { click: () => setSelecting(!isSelecting) },
    });
    const close = h('button', {
        class: 'icon-button icon-button-small selection-close',
        dataset: { action: 'end-selecting' },
        translatedAttrs: { 'aria-label': 'common.close' },
        attrs: { type: 'button' },
        children: [h('span', { class: 'button-icon', html: ICONS.close })],
        on: { click: () => setSelecting(false) },
    });
    const selectAll = h('button', {
        class: 'button button-small button-quiet',
        translation: 'lists.selection.selectAll',
        dataset: { action: 'select-all' },
        attrs: { type: 'button' },
        on: {
            click: () => {
                const ids = options.orderedIds();
                selection.setMany(ids, !isAllSelected(selection, ids));
            },
        },
    });
    const range = h('button', {
        class: 'button button-small button-quiet',
        translation: 'lists.selection.range',
        dataset: { action: 'range' },
        translatedAttrs: { 'data-tooltip': 'lists.selection.rangeHint' },
        attrs: { 'type': 'button', 'aria-pressed': 'false' },
        on: {
            click: () => {
                setRangeMode(!isRangeMode);
                if (isRangeMode) {
                    options.context.dialogs.toast({ key: 'lists.selection.rangeToast' });
                }
            },
        },
    });
    const count = h('span', { class: 'selection-count', attrs: { 'aria-live': 'polite' } });
    // "ZIP (N)" on screen, "Download ZIP (N)" for screen readers.
    const zipLabel = h('span', { translation: 'lists.selection.zip' });
    const zip = h('button', {
        class: 'button button-small button-primary',
        dataset: { action: 'download-zip' },
        translatedAttrs: { 'aria-label': 'lists.selection.downloadZip' },
        attrs: { type: 'button' },
        children: [h('span', { class: 'button-icon', html: ICONS.download }), zipLabel],
        on: { click: () => options.onZip() },
    });

    const syncGroupButton = (button: HTMLButtonElement, key: string, ids: readonly string[]): void => {
        const labels = GROUP_LABELS[options.groupNoun()];
        const label = isSelecting && isAllSelected(selection, ids) ? labels.unselect : labels.select;
        setTranslation(button, label);
        setTranslatedAttribute(button, 'aria-label', {
            key: 'lists.groups.buttonLabel',
            params: { action: { key: label }, group: options.groupLabel(key) },
        });
        // A group of sent files alone has nothing to pick.
        button.hidden = !isSelecting || ids.length === 0;
    };

    return {
        get isSelecting() {
            return isSelecting;
        },
        selectButton,
        close,
        selectAll,
        range,
        count,
        zip,
        setSelecting,
        pick: (fileId, isShift) => {
            if (!isSelecting) {
                setSelecting(true);
            }

            const ordered = options.orderedIds();
            if (isShift && selection.anchor != null) {
                selection.applyRange(ordered, fileId);

                return;
            }

            if (isRangeMode && hasRangeStart) {
                selection.applyRange(ordered, fileId);
                setRangeMode(false);

                return;
            }

            selection.toggle(fileId);
            hasRangeStart = isRangeMode;
        },
        groupButton: (key, ids) => {
            const button = h('button', {
                class: 'files-link',
                dataset: { action: 'select-group', group: key },
                attrs: { type: 'button' },
                on: {
                    click: () => {
                        // Select day selects the rest of a partly selected day; a fully selected day offers Unselect day.
                        const isUnselect = isSelecting && isAllSelected(selection, ids);
                        if (!isSelecting) {
                            setSelecting(true);
                        }

                        selection.setMany(ids, !isUnselect);
                    },
                },
            });
            syncGroupButton(button, key, ids);

            return button;
        },
        sync: (root, idsByGroup) => {
            const ids = options.orderedIds();
            const isEverything = isAllSelected(selection, ids);
            const labels = SELECT_ALL_LABELS[options.isMixed() ? 'mixed' : 'plain'];
            setTranslation(count, { key: 'lists.selection.count', params: { count: selection.size } });
            setTranslation(selectAll, isEverything ? labels.unselect : labels.select);
            setTranslatedAttribute(selectAll, 'aria-label', {
                key: isEverything ? labels.unselectLabel : labels.selectLabel,
                params: { count: ids.length },
            });
            selectAll.disabled = ids.length === 0;
            for (const button of root.querySelectorAll<HTMLButtonElement>('[data-action="select-group"]')) {
                const key = button.dataset.group ?? '';
                syncGroupButton(button, key, idsByGroup.get(key) ?? []);
            }

            const zipCount = options.zippableIds().length;
            const zipParams = { count: zipCount };
            setTranslation(zipLabel, zipCount === 0
                ? 'lists.selection.zip'
                : { key: 'lists.selection.zipCount', params: zipParams });
            setTranslatedAttribute(zip, 'aria-label', zipCount === 0
                ? 'lists.selection.downloadZip'
                : { key: 'lists.selection.downloadZipCount', params: zipParams });
            zip.disabled = zipCount === 0;
        },
    };
}
