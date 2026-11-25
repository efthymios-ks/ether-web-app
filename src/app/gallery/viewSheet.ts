import type { AppContext } from '../appContext.js';
import { h } from '../dom.js';
import type { TranslationKey } from '../localization/translationTypes.js';
import { activeCount, EMPTY_FILTER, SHOW_CHOICES, statusChoicesFor, TYPE_CHOICES, withShow } from './fileFilter.js';
import type { FileFilter, FilterChoice, FilterShow, FilterStatus, FilterType } from './fileFilter.js';
import { openFilesSheet } from './filesSheet.js';
import type { FilesSheet } from './filesSheet.js';

// The View & filter sheet behind the toolbar's one button: Show All | Received | Sent, Group by Day | Month | Year,
// Show as List | Tiles, and the Type and Status boxes, the latter the statuses of the side Show leaves. Every change
// applies at once behind the sheet; Clear filters sets Show back to All and unchecks the boxes, and Done closes it.

export type FilesView = 'list' | 'tiles';
export type FilesGroupBy = 'day' | 'month' | 'year';

export interface ViewSheetOptions {
    readonly context: AppContext;
    readonly view: FilesView;
    readonly groupBy: FilesGroupBy;
    readonly filter: FileFilter;
    readonly onView: (view: FilesView) => void;
    readonly onGroupBy: (groupBy: FilesGroupBy) => void;
    readonly onFilter: (filter: FileFilter) => void;
}

interface Segmented<T extends string> {
    readonly element: HTMLElement;
    set(value: T): void;
}

// A small segmented control with aria-pressed.
function createSegmented<T extends string>(
    label: TranslationKey,
    segments: ReadonlyArray<FilterChoice<T>>,
    value: T,
    onChange: (next: T) => void,
): Segmented<T> {
    const set = (next: T): void => {
        for (const button of buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.choice === next));
        }
    };
    const buttons = segments.map(segment => h('button', {
        class: 'segment',
        translation: segment.label,
        dataset: { choice: segment.id },
        attrs: { 'type': 'button', 'aria-pressed': String(segment.id === value) },
        on: {
            click: () => {
                set(segment.id);
                onChange(segment.id);
            },
        },
    }));

    return {
        element: h('div', {
            class: 'segmented',
            translatedAttrs: { 'aria-label': label },
            attrs: { role: 'group' },
            children: buttons,
        }),
        set,
    };
}

function field(label: TranslationKey, control: HTMLElement): HTMLElement {
    return h('div', {
        class: 'files-sheet-field',
        children: [
            h('span', { class: 'files-sheet-label', translation: label, attrs: { 'aria-hidden': 'true' } }),
            control,
        ],
    });
}

export function openViewSheet(options: ViewSheetOptions): FilesSheet {
    let filter = options.filter;
    const clear = h('button', {
        class: 'button',
        translation: 'lists.view.clearFilters',
        dataset: { action: 'clear-filters' },
        attrs: { type: 'button' },
    });

    const changed = (next: FileFilter): void => {
        filter = next;
        clear.disabled = activeCount(filter) === 0;
        options.onFilter(filter);
    };

    const box = <Id extends string>(
        choice: FilterChoice<Id>,
        isChecked: boolean,
        onToggle: (isOn: boolean) => void,
    ): HTMLElement => {
        const input = h('input', { attrs: { type: 'checkbox', value: choice.id } });
        input.checked = isChecked;
        input.addEventListener('change', () => onToggle(input.checked));

        return h('label', { class: 'filter-option', children: [input, h('span', { translation: choice.label })] });
    };

    const toggled = <Id extends string>(set: ReadonlySet<Id>, id: Id, isOn: boolean): Set<Id> => {
        const next = new Set(set);
        if (isOn) {
            next.add(id);
        } else {
            next.delete(id);
        }

        return next;
    };

    const typeBoxes = (): HTMLElement[] => TYPE_CHOICES.map(choice => box<FilterType>(
        choice,
        filter.types.has(choice.id),
        isOn => changed({ ...filter, types: toggled(filter.types, choice.id, isOn) }),
    ));

    const statusBoxes = (): HTMLElement[] => statusChoicesFor(filter.show).map(choice => box<FilterStatus>(
        choice,
        filter.statuses.has(choice.id),
        isOn => changed({ ...filter, statuses: toggled(filter.statuses, choice.id, isOn) }),
    ));

    const checks = (legend: TranslationKey, boxes: readonly HTMLElement[]): HTMLElement => h('fieldset', {
        class: 'files-sheet-field files-sheet-checks',
        children: [h('legend', { class: 'files-sheet-label', translation: legend }), ...boxes],
    });

    const types = checks('lists.view.type', typeBoxes());
    const statuses = checks('lists.view.status', statusBoxes());
    const legendOf = (fieldset: HTMLElement): Element[] => [...fieldset.children].slice(0, 1);
    // Show decides which statuses can match, so the boxes are drawn again for the side it leaves.
    const show = createSegmented<FilterShow>('lists.view.show', SHOW_CHOICES, filter.show, next => {
        changed(withShow(filter, next));
        statuses.replaceChildren(...legendOf(statuses), ...statusBoxes());
    });

    clear.addEventListener('click', () => {
        changed(EMPTY_FILTER);
        show.set(EMPTY_FILTER.show);
        types.replaceChildren(...legendOf(types), ...typeBoxes());
        statuses.replaceChildren(...legendOf(statuses), ...statusBoxes());
        show.element.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    });
    clear.disabled = activeCount(filter) === 0;
    const done = h('button', {
        class: 'button button-primary',
        translation: 'common.done',
        dataset: { action: 'done' },
        attrs: { type: 'button' },
    });
    const sheet = openFilesSheet({
        context: options.context,
        title: { key: 'lists.view.title' },
        className: 'files-view-sheet',
        children: [
            field('lists.view.show', show.element),
            field('lists.view.groupBy', createSegmented<FilesGroupBy>('lists.view.groupBy', [
                { id: 'day', label: 'lists.view.day' },
                { id: 'month', label: 'lists.view.month' },
                { id: 'year', label: 'lists.view.year' },
            ], options.groupBy, options.onGroupBy).element),
            field('lists.view.showAs', createSegmented<FilesView>('lists.view.showAs', [
                { id: 'list', label: 'lists.view.list' },
                { id: 'tiles', label: 'lists.view.tiles' },
            ], options.view, options.onView).element),
            types,
            statuses,
            h('div', { class: 'files-sheet-actions', children: [clear, done] }),
        ],
    });
    done.addEventListener('click', () => sheet.close());

    return sheet;
}
