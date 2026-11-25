import type { FileRecord, GalleryGroup, GalleryItem, GalleryStatus } from '../../client/clientTypes.js';
import { toGalleryItem } from '../../client/gallery.js';
import type { AppContext } from '../appContext.js';
import { h, setText, setTranslatedAttribute, setTranslation } from '../dom.js';
import { categoryOf } from '../fileIcon.js';
import { formatDay, formatMonth, formatPercent } from '../format.js';
import { openFileDetails } from '../history/fileDetails.js';
import { createVirtualList } from '../history/virtualList.js';
import type { ListPlace, VirtualList } from '../history/virtualList.js';
import { ICONS } from '../icons.js';
import { onLanguageChange, t } from '../localization/translations.js';
import type { TranslationKey } from '../localization/translationTypes.js';
import { createThrottle } from '../throttle.js';
import { describeClientError } from '../transfers/fileActions.js';
import type { FileActions } from '../transfers/fileActions.js';
import { peerNameFor } from '../transfers/fileErrors.js';
import { exceptionStatus, fileStatus, isDownloaded, listStatus, percentOf } from '../transfers/fileStatus.js';
import type { ListStatus } from '../transfers/fileStatus.js';
import { activeCount, boxCount, EMPTY_FILTER, filterLabels, filterStatusOf, matchesFilter } from './fileFilter.js';
import type { FileFilter, FilterShow } from './fileFilter.js';
import { createSearchField, matchesSearch, searchWords } from './fileSearch.js';
import { createGalleryList } from './galleryList.js';
import type { GalleryList } from './galleryList.js';
import {
    buildRows,
    cellSizeFor,
    columnsFor,
    CELL_GAP,
    flattenItems,
    itemKey,
    rowHasFile,
    rowHeightFor,
} from './galleryLayout.js';
import type { GalleryRow } from './galleryLayout.js';
import { createSelection } from './gallerySelection.js';
import { createGalleryTile } from './galleryTile.js';
import type { GalleryTile, TileStatus, TileView } from './galleryTile.js';
import { openGalleryViewer } from './galleryViewer.js';
import { canDownloadZip, openRowMenu } from './rowMenu.js';
import { createSelectionControls, hiddenText } from './selectionControls.js';
import { openViewSheet } from './viewSheet.js';
import type { FilesGroupBy, FilesView } from './viewSheet.js';

// The session's list (§4.5, §18.3): every file of one session, received and sent, as a List of rows or as Tiles
// (the virtualised thumbnail grid, GL-01), grouped by day, month or year. The toolbar is
// [Search] [New] [Select] [View & filter]: New downloads every received file not downloaded yet as one ZIP;
// the sheet behind the last button sets Show (All, Received or Sent), the grouping, the view and the Type and
// Status filters, and a "Filtered: … Clear" line above the list says what hides files. Only received files can be
// selected, for Download ZIP and Delete; sent ones are dimmed while selecting. List | Tiles is remembered per
// device; search, filter and selection carry over between the views, and switching keeps the same item at the top.
// Rows and tiles follow live progress and state in place; only files new to the session reload the list. Their
// words follow the language; what is drawn in it (group names, dates, percents, the "Filtered: …" line) is drawn
// again in place after a switch. A received and a sent copy of the same file share its ID, so items are known by
// their key (galleryLayout.ts' itemKey).

export interface FilesPanelOptions {
    readonly context: AppContext;
    readonly actions: FileActions;
    readonly sessionId: string;
    readonly scroller: HTMLElement;
    // Selecting turned on or off, so the screen can clear the way for the selection bar.
    readonly onSelectingChange?: (isSelecting: boolean) => void;
}

export interface FilesPanel {
    readonly element: HTMLElement;
    reloadAsync(): Promise<void>;
    dispose(): void;
}

export const FILES_VIEW_KEY = 'ether.files.view';

type ItemTest = (item: GalleryItem) => boolean;

// A tile's status in the List's words while its file's record isn't loaded.
const GALLERY_STATUS: Readonly<Record<GalleryStatus, TileStatus>> = Object.freeze({
    waiting: { text: { key: 'transfers.status.waiting' }, tone: 'muted' },
    receiving: { text: { key: 'transfers.status.receiving' }, tone: 'accent' },
    received: { text: { key: 'transfers.status.notDownloaded' }, tone: 'warn' },
    saved: { text: { key: 'transfers.status.downloaded' }, tone: 'ok' },
    failed: { text: { key: 'transfers.status.failed' }, tone: 'fail' },
    queued: { text: { key: 'transfers.status.notSentYet' }, tone: 'muted' },
    sending: { text: { key: 'transfers.status.sending' }, tone: 'accent' },
    sent: { text: { key: 'transfers.status.sent' }, tone: 'ok' },
});

// What the empty list says with no box checked, by what Show keeps.
const NOTHING_YET: Readonly<Record<FilterShow, TranslationKey>> = Object.freeze({
    all: 'lists.empty.nothingYet',
    in: 'lists.empty.nothingReceived',
    out: 'lists.empty.nothingSent',
});

function tileStatusOf({ translation, tone }: ListStatus): TileStatus {
    return { text: translation, tone };
}

// The plain ends of a transfer, which have no tag, and Downloaded, which has its ✓ instead.
const UNTAGGED_STATUSES: readonly GalleryStatus[] = ['received', 'saved', 'sent'];

const MOVING_STATUSES: readonly GalleryStatus[] = ['receiving', 'sending'];

// Only received files can be selected: Download ZIP and Delete take nothing else.
function isPickable(file: Pick<GalleryItem, 'direction'>): boolean {
    return file.direction === 'in';
}

// The item as the client would list it now: status, progress and stored data from the file's latest record.
// A thumbnail never goes away, and the client flags one without a record event (it says 'thumb' instead), so
// a record from an event may not know of it yet.
function refreshItem(item: GalleryItem, record: FileRecord): GalleryItem {
    const latest = toGalleryItem(record);
    const { progress: _, ...rest } = item;

    return {
        ...rest,
        status: latest.status,
        ...(latest.progress == null ? {} : { progress: latest.progress }),
        hasThumbnail: item.hasThumbnail || latest.hasThumbnail,
        hasData: latest.hasData,
    };
}

function readChoice<T extends string>(key: string, choices: readonly T[], fallback: T): T {
    try {
        const stored = localStorage.getItem(key);

        return choices.find(choice => choice === stored) ?? fallback;
    } catch {
        return fallback;
    }
}

function storeChoice(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // The choice then lasts for this screen only.
    }
}

// Day groups as the client returns them, or merged into months ('YYYY-MM') or years ('YYYY'), newest first
// either way. A group without a date keeps its own key.
export function groupFiles(groups: readonly GalleryGroup[], groupBy: FilesGroupBy): GalleryGroup[] {
    if (groupBy === 'day') {
        return [...groups];
    }

    const keyLength = groupBy === 'month' ? 7 : 4;
    const merged = new Map<string, GalleryItem[]>();
    for (const group of groups) {
        const key = /^\d{4}-\d{2}-\d{2}$/.test(group.day) ? group.day.slice(0, keyLength) : group.day;
        merged.set(key, [...(merged.get(key) ?? []), ...group.items]);
    }

    return [...merged].map(([day, items]) => ({ day, items }));
}

// "Mon 23 Nov 2026", "November 2026" or "2026".
export function groupLabel(key: string): string {
    if (/^\d{4}$/.test(key)) {
        return key;
    }

    return /^\d{4}-\d{2}$/.test(key) ? formatMonth(key) : formatDay(key);
}

export function createFilesPanel(options: FilesPanelOptions): FilesPanel {
    const { context, actions, sessionId } = options;
    const selection = createSelection();
    // The tiles on screen, by item key, and the ones whose row has just left it.
    const tiles = new Map<string, GalleryTile>();
    const releasedTiles = new Set<string>();
    let isReleaseScheduled = false;
    // What the client returned, kept up to date from the tracker, and what the filter and the grouping make
    // of it.
    let loadedGroups: GalleryGroup[] = [];
    let loadedByKey = new Map<string, GalleryItem>();
    let groups: GalleryGroup[] = [];
    let items: GalleryItem[] = [];
    let columns = 4;
    let cellSize = 84;
    let isDisposed = false;
    let view: FilesView = readChoice<FilesView>(FILES_VIEW_KEY, ['list', 'tiles'], 'list');
    // The lists always open grouped by month; Day or Year lasts while the panel is open.
    let groupBy: FilesGroupBy = 'month';
    // The files' records by item key: the List view's rows and what Download ZIP and Delete may take.
    let records = new Map<string, FileRecord>();
    let list: GalleryList | undefined;

    // Show and the Type and Status boxes of the View & filter sheet.
    let filter: FileFilter = EMPTY_FILTER;
    const searchField = createSearchField({ onChange: () => applyFilter() });
    // Stored, verified and not damaged. A file that just finished counts at once: the tracker's latest record
    // wins over the last reload's record and item.
    const isStored = (item: GalleryItem): boolean => {
        const latest = latestRecord(item);

        return latest == null ? item.hasData : latest.state === 'done' && latest.hasData && latest.note !== 'damaged';
    };
    // Selected received items stored in the app: what Download ZIP (N) and Delete (N) take.
    const chosen = (): GalleryItem[] => items
        .filter(item => selection.has(itemKey(item)) && isPickable(item) && isStored(item));
    const zippable = (): string[] => chosen().map(item => item.fileId);
    const controls = createSelectionControls({
        context,
        selection,
        orderedIds: () => items.filter(isPickable).map(itemKey),
        isMixed: () => filter.show === 'all',
        zippableIds: zippable,
        onSelectingChange: isOn => {
            element.dataset.selecting = String(isOn);
            selectionBar.hidden = !isOn;
            syncSelectionMarks();
            options.onSelectingChange?.(isOn);
        },
        onZip: () => void zipSelectionAsync(),
        groupNoun: () => groupBy,
        groupLabel,
    });
    // "Delete (N)", in red beside ZIP (N).
    const deleteLabel = h('span', { translation: 'lists.selection.delete' });
    const deleteSelected = h('button', {
        class: 'button button-small button-danger selection-delete',
        dataset: { action: 'delete-selected' },
        attrs: { type: 'button' },
        children: [h('span', { class: 'button-icon', html: ICONS.trash }), deleteLabel],
        on: { click: () => void deleteSelectionAsync() },
    });
    // "✕ · N selected · Select all · Range", then ZIP (N) and Delete (N) side by side while received files show.
    const selectionActions = h('div', {
        class: 'selection-actions',
        children: [controls.zip, deleteSelected],
    });
    // Sticky at the bottom of the view while selecting.
    const selectionBar = h('div', {
        class: 'selection-bar',
        translatedAttrs: { 'aria-label': 'lists.selection.label' },
        attrs: { hidden: true, role: 'toolbar' },
        children: [
            h('div', {
                class: 'selection-head',
                children: [controls.close, controls.count, controls.selectAll, controls.range],
            }),
            selectionActions,
        ],
    });
    // New: every received file stored here and not downloaded yet, as one ZIP, without selecting. It shows no
    // count; it is there while anything is new.
    const downloadNew = h('button', {
        class: 'button button-small button-primary download-new',
        dataset: { action: 'download-new' },
        translatedAttrs: {
            'aria-label': 'lists.selection.downloadNewLabel',
            'data-tooltip': 'lists.selection.downloadNewLabel',
        },
        attrs: { type: 'button', hidden: true },
        children: [
            h('span', { class: 'button-icon', html: ICONS.download }),
            h('span', { translation: 'lists.selection.downloadNew' }),
        ],
        on: { click: () => void downloadNewAsync() },
    });
    const viewLabel = hiddenText('lists.view.button');
    const viewDot = h('span', { class: 'files-view-dot', attrs: { 'aria-hidden': 'true', 'hidden': true } });
    const viewButton = h('button', {
        class: 'icon-button files-tool',
        dataset: { action: 'view' },
        translatedAttrs: { 'data-tooltip': 'lists.view.button' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        children: [h('span', { class: 'button-icon', html: ICONS.sliders }), viewLabel, viewDot],
        on: { click: () => openView() },
    });
    const toolbar = h('div', {
        class: 'files-toolbar',
        children: [searchField.element, downloadNew, controls.selectButton, viewButton],
    });
    // "Filtered: Sent · Photos · Failed  Clear", while anything but the search hides files.
    const filteredText = h('span', { class: 'files-filtered-text' });
    const filtered = h('div', {
        class: 'files-filtered',
        attrs: { hidden: true },
        children: [
            filteredText,
            h('button', {
                class: 'files-link',
                translation: 'lists.filter.clear',
                translatedAttrs: { 'aria-label': 'lists.filter.clearLabel' },
                dataset: { action: 'clear-filtered' },
                attrs: { type: 'button' },
                on: {
                    click: () => {
                        setFilter(EMPTY_FILTER);
                        viewButton.focus();
                    },
                },
            }),
        ],
    });
    const emptyText = h('p', { class: 'files-empty-text' });
    const clearSearch = h('button', {
        class: 'button button-small',
        translation: 'lists.empty.clearSearch',
        dataset: { action: 'clear-search' },
        attrs: { type: 'button' },
        on: {
            click: () => {
                searchField.clear();
                searchField.focus();
            },
        },
    });
    // Once clearing the filters brings files back, the note and this button go, so focus moves to the search.
    const clearFilters = h('button', {
        class: 'button button-small',
        translation: 'lists.empty.clearFilters',
        dataset: { action: 'clear-filters' },
        attrs: { type: 'button', hidden: true },
        on: {
            click: () => {
                setFilter(EMPTY_FILTER);
                if (empty.hidden) {
                    searchField.focus();
                }
            },
        },
    });
    const emptyActions = h('div', {
        class: 'files-empty-actions',
        attrs: { hidden: true },
        children: [clearSearch, clearFilters],
    });
    const empty = h('div', {
        class: 'empty-note files-empty',
        attrs: { hidden: true },
        children: [emptyText, emptyActions],
    });
    const grid: VirtualList<GalleryRow> = createVirtualList<GalleryRow>({
        scroller: options.scroller,
        className: 'gallery-grid',
        role: 'grid',
        rowHeight: row => rowHeightFor(row, cellSize),
        renderRow: row => (row.kind === 'header' ? renderGridHeader(row) : renderCells(row)),
        releaseRow: rowElement => releaseTiles(rowElement),
    });
    setTranslatedAttribute(grid.element, 'aria-label', 'lists.files');
    const element = h('div', {
        class: 'files-panel',
        dataset: { view, groupBy, show: filter.show },
        children: [toolbar, filtered, empty, grid.element, selectionBar],
    });

    // Show and the Type and Status boxes over one item, with its record when loaded.
    const isShownBy = (item: GalleryItem, record: FileRecord | undefined): boolean => matchesFilter(filter, {
        direction: item.direction,
        category: categoryOf(item),
        status: filterStatusOf(item, record),
    });

    // The file's latest record: the tracker's, else the one the last reload brought.
    const latestRecord = (item: GalleryItem): FileRecord | undefined => context.tracker.getRecord(item)
        ?? records.get(itemKey(item));

    // The keys of a group that can be picked: its received files.
    const pickableKeys = (keys: readonly string[]): string[] => keys.filter(key => {
        const item = loadedByKey.get(key);

        return item != null && isPickable(item);
    });

    // A group's header in either view: "Today 12", and Select day or month while selecting, which takes the
    // group's received files. Screen readers hear the count as "12 items".
    const renderGroupHeader = (key: string, keys: readonly string[]): HTMLElement => h('div', {
        class: 'gallery-day',
        children: [
            h('h3', { class: 'gallery-day-title', text: groupLabel(key), dataset: { group: key } }),
            h('span', {
                class: 'gallery-day-count',
                children: [
                    h('span', {
                        translation: { key: 'lists.groups.countNumber', params: { count: keys.length } },
                        attrs: { 'aria-hidden': 'true' },
                    }),
                    hiddenText({ key: 'lists.groups.count', params: { count: keys.length } }),
                ],
            }),
            controls.groupButton(key, pickableKeys(keys)),
        ],
    });

    // Group names are drawn in the current language, as "Mon 23 Nov 2026" or "November 2026".
    const relabelGroups = (): void => {
        for (const title of element.querySelectorAll<HTMLElement>('.gallery-day-title')) {
            setText(title, groupLabel(title.dataset.group ?? ''));
        }
    };

    // Details for a row or a tile: its preview opens the full-size viewer at that file.
    const openDetails = (record: FileRecord): void => {
        openFileDetails({
            context,
            actions,
            record,
            onView: () => openViewer(itemKey(record)),
            onChanged: () => void reloadAsync(),
        });
    };

    const openViewer = (key: string): void => {
        const index = items.findIndex(other => itemKey(other) === key);
        if (index < 0) {
            return;
        }

        openGalleryViewer({ context, actions, sessionId, items, index, onChanged: () => void reloadAsync() });
    };

    const createList = (): GalleryList => createGalleryList({
        context,
        actions,
        scroller: options.scroller,
        selectable: {
            pick: (record, isShift) => controls.pick(itemKey(record), isShift),
            canPick: isPickable,
        },
        onDetails: openDetails,
        isSelecting: () => controls.isSelecting,
        isSelected: record => selection.has(itemKey(record)),
        renderHeader: renderGroupHeader,
    });

    const openView = (): void => {
        openViewSheet({
            context,
            view,
            groupBy,
            filter,
            onView: setView,
            onGroupBy: setGroupBy,
            onFilter: setFilter,
        });
    };

    // A row that leaves the screen takes its tiles and their thumbnails with it (GL-02), unless the same pass
    // draws them again: a new layout releases every row and at once draws the ones in view with the same tiles.
    const flushReleasedTiles = (): void => {
        isReleaseScheduled = false;
        for (const key of releasedTiles) {
            tiles.get(key)?.dispose();
            tiles.delete(key);
        }

        releasedTiles.clear();
    };

    const releaseTiles = (rowElement: HTMLElement): void => {
        for (const cell of rowElement.querySelectorAll<HTMLElement>('.gallery-cell')) {
            releasedTiles.add(cell.dataset.key ?? '');
        }

        if (!isReleaseScheduled) {
            isReleaseScheduled = true;
            queueMicrotask(flushReleasedTiles);
        }
    };

    const renderGridHeader = (row: Extract<GalleryRow, { kind: 'header' }>): HTMLElement => {
        const header = renderGroupHeader(row.day, row.items.map(itemKey));
        header.setAttribute('role', 'row');
        header.querySelector('.gallery-day-title')?.setAttribute('role', 'rowheader');

        return header;
    };

    // A tile says what the List row says, from the file's latest record or from the item until it is loaded:
    // a tag only for an exception or a moving file's percent, and a ✓ once downloaded. A moving file's ring
    // follows the live progress, then the progress its record was loaded with.
    const tileViewOf = (item: GalleryItem): TileView => {
        const record = latestRecord(item);
        const peer = peerNameFor(context, sessionId);
        const status: TileStatus = record == null
            ? GALLERY_STATUS[item.status]
            : tileStatusOf(listStatus(record, peer));
        const isDone = record == null ? item.status === 'saved' : isDownloaded(record);
        const recordException = record == null ? undefined : exceptionStatus(record, peer);
        const exception = record == null
            ? (UNTAGGED_STATUSES.includes(item.status) ? undefined : status)
            : (recordException == null ? undefined : tileStatusOf(recordException));
        const live = context.tracker.getProgress(item);
        const pages = record?.pagination;
        const recorded = pages != null && pages.totalPages > 0 ? pages.pagesDone / pages.totalPages : item.progress;
        const progress = live == null ? recorded ?? 0 : percentOf(live) / 100;
        const hasRing = MOVING_STATUSES.includes(item.status);
        const isActive = record == null ? hasRing : fileStatus(record, peer).isMoving;
        const percent: TileStatus = { text: formatPercent(progress * 100), tone: 'accent' };

        return {
            item,
            status,
            tag: isDone ? undefined : (isActive ? percent : exception),
            isDownloaded: isDone,
            progress: hasRing ? progress : undefined,
            isSelected: controls.isSelecting ? selection.has(itemKey(item)) : undefined,
            isPickable: isPickable(item),
        };
    };

    // A file's tile is drawn once and then updated, by a new layout as by progress.
    const renderCell = (rowItem: GalleryItem, index: number): HTMLElement => {
        const key = itemKey(rowItem);
        const item = loadedByKey.get(key) ?? rowItem;
        let tile = tiles.get(key);
        if (tile == null) {
            tile = createGalleryTile({ context, onClick: (clicked, event) => onCellClick(clicked, event) });
            tile.element.dataset.key = key;
            tiles.set(key, tile);
        }

        releasedTiles.delete(key);
        tile.element.dataset.index = String(index);
        tile.update(tileViewOf(item));

        return tile.element;
    };

    const updateTiles = (keys: Iterable<string>): void => {
        for (const key of new Set(keys)) {
            const tile = tiles.get(key);
            const item = loadedByKey.get(key);
            if (tile != null && item != null) {
                tile.update(tileViewOf(item));
            }
        }
    };

    const renderCells = (row: Extract<GalleryRow, { kind: 'cells' }>): HTMLElement => {
        const rowElement = h('div', {
            class: 'gallery-row',
            attrs: { role: 'row' },
            children: row.items.map((item, offset) => renderCell(item, row.firstIndex + offset)),
        });
        rowElement.style.setProperty('--columns', String(columns));
        rowElement.style.setProperty('--cell-size', `${cellSize}px`);

        return rowElement;
    };

    // A tile opens what a row opens: a finished file's Details, an unfinished one's actions. While selecting, a
    // received tile picks itself and a sent one does nothing; Shift-click on a received tile starts selecting.
    // A file whose record isn't loaded yet opens the viewer.
    const onCellClick = (clicked: GalleryItem, event: MouseEvent): void => {
        const key = itemKey(clicked);
        if (controls.isSelecting || (event.shiftKey && isPickable(clicked))) {
            if (isPickable(clicked)) {
                controls.pick(key, event.shiftKey);
            }

            return;
        }

        const item = loadedByKey.get(key);
        const record = item == null ? records.get(key) : latestRecord(item);
        if (record == null) {
            openViewer(key);

            return;
        }

        if (record.state === 'done' && record.note !== 'moved') {
            openDetails(record);

            return;
        }

        openRowMenu({
            context,
            actions,
            record: () => (item == null ? undefined : latestRecord(item)) ?? record,
            onDetails: openDetails,
        });
    };

    // The bar's second line goes while no received file shows: neither Download ZIP nor Delete applies.
    const syncSelectionMarks = (): void => {
        for (const cell of grid.element.querySelectorAll<HTMLElement>('.gallery-cell')) {
            const key = cell.dataset.key ?? '';
            const canPick = cell.dataset.pickable === 'true';
            if (controls.isSelecting && canPick) {
                cell.setAttribute('aria-selected', String(selection.has(key)));
            } else {
                cell.removeAttribute('aria-selected');
            }

            if (controls.isSelecting && !canPick) {
                cell.setAttribute('aria-disabled', 'true');
            } else {
                cell.removeAttribute('aria-disabled');
            }
        }

        list?.syncSelection();
        const groupKeys = groups.map(group => [group.day, group.items.filter(isPickable).map(itemKey)] as const);
        controls.sync(element, new Map(groupKeys));
        const deleteCount = chosen().length;
        setTranslation(deleteLabel, deleteCount === 0
            ? 'lists.selection.delete'
            : { key: 'lists.selection.deleteCount', params: { count: deleteCount } });
        deleteSelected.disabled = deleteCount === 0;
        selectionActions.hidden = !items.some(isPickable);
    };

    // The received files stored here that no ZIP has taken yet, as the tracker knows them now.
    const newFileIds = (): string[] => [...records.values()]
        .map(record => context.tracker.getRecord(record) ?? record)
        .filter(record => canDownloadZip(record) && record.savedAt == null)
        .map(record => record.fileId);

    // New shows while there is something new to download, and never under Sent.
    const syncDownloadNew = (): void => {
        downloadNew.hidden = newFileIds().length === 0 || filter.show === 'out';
    };

    // Once downloaded the files are no longer new, so the button goes.
    const downloadNewAsync = async (): Promise<void> => {
        const fileIds = newFileIds();
        if (fileIds.length === 0) {
            return;
        }

        downloadNew.disabled = true;
        try {
            await actions.downloadZipAsync(fileIds, sessionId);
        } finally {
            downloadNew.disabled = false;
        }
    };

    const zipSelectionAsync = async (): Promise<void> => {
        const fileIds = zippable();
        if (fileIds.length === 0) {
            return;
        }

        controls.zip.disabled = true;
        try {
            if (await actions.downloadZipAsync(fileIds, sessionId)) {
                controls.setSelecting(false);
            }
        } finally {
            controls.zip.disabled = false;
        }
    };

    // Nothing is ever deleted by itself: the user picks the files and confirms with their count and size.
    const deleteSelectionAsync = async (): Promise<void> => {
        const picked = chosen();
        if (picked.length === 0) {
            return;
        }

        const bytes = picked.reduce((total, item) => total + item.size, 0);
        const isConfirmed = await context.dialogs.confirmAsync({
            title: { key: 'lists.selection.deleteTitle', params: { count: picked.length, size: { size: bytes } } },
            message: { key: 'lists.selection.deleteMessage' },
            confirmLabel: { key: 'lists.selection.delete' },
            danger: true,
        });
        if (!isConfirmed) {
            return;
        }

        try {
            await context.client.deleteReceivedManyAsync(sessionId, picked.map(item => item.fileId));
            context.dialogs.toast({ key: 'lists.selection.deleted', params: { count: picked.length } }, { tone: 'ok' });
        } catch (error) {
            context.dialogs.toast(describeClientError(error), { tone: 'fail' });
        }

        selection.clear();
        context.notifyDataChanged();
    };

    const measure = (): boolean => {
        const width = grid.element.clientWidth > 0 ? grid.element.clientWidth : options.scroller.clientWidth;
        if (width <= 0) {
            return false;
        }

        const nextColumns = columnsFor(width);
        const nextCellSize = cellSizeFor(width, nextColumns, CELL_GAP);
        const isChanged = nextColumns !== columns || Math.abs(nextCellSize - cellSize) > 0.5;
        columns = nextColumns;
        cellSize = nextCellSize;

        return isChanged;
    };

    // The reader's place: the first file at the top of the view and its distance from there, by item key, so it
    // carries over between List and Tiles and across regrouping.
    const capturePlace = (): ListPlace | undefined => (view === 'list'
        ? list?.place()
        : grid.place(row => (row.kind === 'cells' && row.items[0] != null ? itemKey(row.items[0]) : undefined)));

    // GL-01: on rotation, when switching view or grouping, and when files are added or regrouped above the reader,
    // the file they look at stays where it is; files added below move nothing.
    const layout = (place: ListPlace | undefined): void => {
        if (view === 'list') {
            // The hidden grid draws nothing while the list is shown.
            grid.setRows([]);
            list?.setGroups(groups, records);
            if (place != null) {
                list?.restorePlace(place);
            }

            return;
        }

        grid.setRows(buildRows(groups, columns));
        if (place != null) {
            grid.restorePlace(place, rowHasFile);
        }
    };

    // Why nothing shows. With a search typed, the filters share the blame when they hide what the search finds,
    // or hide everything by themselves; the note then offers to clear either.
    const syncEmpty = (isSearching: boolean, isFiltered: ItemTest, isFound: ItemTest): void => {
        empty.hidden = items.length > 0;
        if (empty.hidden) {
            return;
        }

        const hasFilters = activeCount(filter) > 0;
        emptyActions.hidden = !isSearching;
        if (!isSearching) {
            setTranslation(emptyText, boxCount(filter) > 0 ? 'lists.empty.noMatch' : NOTHING_YET[filter.show]);

            return;
        }

        const loaded = flattenItems(loadedGroups);
        const isFiltersToo = hasFilters && (loaded.some(isFound) || !loaded.some(isFiltered));
        const query = searchField.query.trim();
        setTranslation(emptyText, {
            key: isFiltersToo ? 'lists.empty.noSearchMatchFiltered' : 'lists.empty.noSearchMatch',
            params: { query },
        });
        clearFilters.hidden = !isFiltersToo;
    };

    // A search shortens the list, and a shorter page would pull the view, and the field with it, down under the
    // reader's finger. While a search is typed, the panel keeps at least the height that holds the view still;
    // the hold goes only once the rows are back, or the page would shrink for a moment and lose the place.
    const holdView = (): void => {
        if (element.getClientRects().length === 0) {
            return;
        }

        const { scroller } = options;
        const panelTop = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
            + scroller.scrollTop;
        const height = scroller.scrollTop + scroller.clientHeight - panelTop;
        element.style.setProperty('min-block-size', `${Math.max(0, Math.ceil(height))}px`);
    };

    // The search, Show and the Type and Status boxes over the loaded rows, then the grouping; Select all, Select
    // day or month, Download ZIP and Delete then act on the received files shown.
    const applyFilter = (place: ListPlace | undefined = capturePlace()): void => {
        const words = searchWords(searchField.query);
        const isFiltered: ItemTest = item => isShownBy(item, records.get(itemKey(item)));
        const isFound: ItemTest = item => {
            const folderPath = records.get(itemKey(item))?.relativePath;

            return matchesSearch(words, [item.name, folderPath]);
        };
        const shown = loadedGroups
            .map(group => ({ ...group, items: group.items.filter(item => isFiltered(item) && isFound(item)) }))
            .filter(group => group.items.length > 0);
        groups = groupFiles(shown, groupBy);
        items = flattenItems(groups);
        selection.retain(items.filter(isPickable).map(itemKey));
        const isSearching = words.length > 0;
        syncEmpty(isSearching, isFiltered, isFound);
        if (isSearching) {
            holdView();
        }

        measure();
        layout(place);
        if (!isSearching) {
            element.style.removeProperty('min-block-size');
        }

        syncSelectionMarks();
        syncDownloadNew();
    };

    const setLoaded = (next: GalleryGroup[]): void => {
        loadedGroups = next;
        loadedByKey = new Map(flattenItems(next).map(item => [itemKey(item), item]));
    };

    const replaceLoaded = (replace: (item: GalleryItem) => GalleryItem): void => {
        setLoaded(loadedGroups.map(group => ({ ...group, items: group.items.map(replace) })));
    };

    const reloadAsync = async (place?: ListPlace): Promise<void> => {
        const [loaded, files] = await Promise.all([
            context.client.listGalleryAsync({ sessionId, filter: 'all', groupBy: 'day' }),
            context.client.listFilesAsync({ sessionId }).catch(() => undefined),
        ]);
        if (isDisposed) {
            return;
        }

        if (files != null) {
            records = new Map(files.map(record => [itemKey(record), record]));
        }

        // The tracker may already know more than the store said a moment ago.
        setLoaded(loaded.map(group => ({
            ...group,
            items: group.items.map(item => {
                const latest = context.tracker.getRecord(item);

                return latest == null ? item : refreshItem(item, latest);
            }),
        })));
        applyFilter(place ?? capturePlace());
    };

    // Files the list already holds change in memory: their rows and tiles update themselves, and the list moves
    // only when a change shows or hides a file under the filter, keeping the reader's place.
    const refreshItems = (changed: readonly FileRecord[]): void => {
        const known = new Map(changed
            .filter(record => records.has(itemKey(record)))
            .map(record => [itemKey(record), record]));
        if (known.size === 0) {
            return;
        }

        const before = new Map(records);
        let isMoved = false;
        for (const [key, record] of known) {
            records.set(key, record);
        }

        replaceLoaded(item => {
            const record = known.get(itemKey(item));
            if (record == null) {
                return item;
            }

            const refreshed = refreshItem(item, record);
            isMoved ||= isShownBy(refreshed, record) !== isShownBy(item, before.get(itemKey(item)));

            return refreshed;
        });
        if (isMoved) {
            applyFilter();

            return;
        }

        const latest = (item: GalleryItem): GalleryItem => loadedByKey.get(itemKey(item)) ?? item;
        groups = groups.map(group => ({ ...group, items: group.items.map(latest) }));
        items = flattenItems(groups);
        updateTiles(known.keys());
        syncDownloadNew();
    };

    const setView = (next: FilesView): void => {
        if (next === view) {
            return;
        }

        const place = capturePlace();
        view = next;
        storeChoice(FILES_VIEW_KEY, next);
        element.dataset.view = next;
        if (next === 'list') {
            list = createList();
            grid.element.replaceWith(list.element);
            void reloadAsync(place);

            return;
        }

        list?.element.replaceWith(grid.element);
        list?.dispose();
        list = undefined;
        measure();
        layout(place);
        syncSelectionMarks();
    };

    const setGroupBy = (next: FilesGroupBy): void => {
        if (next === groupBy) {
            return;
        }

        const place = capturePlace();
        groupBy = next;
        element.dataset.groupBy = next;
        applyFilter(place);
    };

    // The dot on View & filter and the "Filtered: …" line say whether anything but the search hides files, Show
    // included. The line's filters are joined in the current language, so a switch draws it again.
    const syncFiltered = (): void => {
        const labels = filterLabels(filter);
        const count = activeCount(filter);
        viewDot.hidden = count === 0;
        setTranslation(viewLabel, count === 0
            ? 'lists.view.button'
            : { key: 'lists.view.buttonFiltered', params: { count } });
        filtered.hidden = labels.length === 0;
        setTranslation(filteredText, {
            key: 'lists.filter.filtered',
            params: { filters: labels.map(label => t(label)).join(' · ') },
        });
    };

    // Sent files can't be selected, so Sent has no Select and ends selecting.
    const setFilter = (next: FileFilter): void => {
        filter = next;
        element.dataset.show = next.show;
        controls.selectButton.hidden = next.show === 'out';
        if (next.show === 'out' && controls.isSelecting) {
            controls.setSelecting(false);
        }

        syncFiltered();
        applyFilter();
    };

    // At most one reload every half second: files arriving one after another show up while the batch still runs.
    const reload = createThrottle(() => {
        void reloadAsync();
    }, 500);

    // Escape clears the selection first, then leaves selecting; an open dialog or the viewer gets it instead.
    const onKeyDown = (event: KeyboardEvent): void => {
        if (
            event.key !== 'Escape'
            || event.defaultPrevented
            || !controls.isSelecting
            || !element.isConnected
            || element.closest('[hidden]') != null
        ) {
            return;
        }

        if (document.querySelector('.dialog-backdrop') != null) {
            return;
        }

        event.preventDefault();
        if (selection.size > 0) {
            selection.clear();

            return;
        }

        controls.setSelecting(false);
    };
    document.addEventListener('keydown', onKeyDown);

    const resizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            const place = capturePlace();
            if (measure()) {
                layout(place);
            }
        })
        : undefined;
    resizeObserver?.observe(grid.element);

    const unsubscribers = [
        selection.onChange(syncSelectionMarks),
        context.tracker.onChange(change => {
            const mine = change.records.filter(record => record.sessionId === sessionId);
            const progressHere = change.progress.filter(progress => progress.sessionId === sessionId);
            // Rows and tiles update in place from live events; only a file new to the session reloads the list.
            list?.updateRecords(mine);
            list?.updateProgress(progressHere);
            if (mine.some(record => !records.has(itemKey(record)))) {
                reload.schedule();
            }

            refreshItems(mine);
            updateTiles(progressHere.map(itemKey));
            if (mine.length > 0 && controls.isSelecting) {
                syncSelectionMarks();
            }
        }),
        // A thumbnail is told by file ID alone, so both copies of a file sent both ways load it.
        context.client.on('thumb', (fileId, thumbSessionId) => {
            if (thumbSessionId !== sessionId) {
                return;
            }

            list?.refreshThumbnail(fileId);
            for (const [key, item] of loadedByKey) {
                if (item.fileId === fileId) {
                    tiles.get(key)?.loadThumbnail();
                }
            }

            // A tile drawn later, once scrolled to, loads it too.
            if ([...loadedByKey.values()].some(item => item.fileId === fileId && !item.hasThumbnail)) {
                replaceLoaded(item => (item.fileId === fileId ? { ...item, hasThumbnail: true } : item));
            }
        }),
        context.onDataChanged(() => reload.schedule()),
        onLanguageChange(() => {
            relabelGroups();
            syncFiltered();
            syncSelectionMarks();
            updateTiles(tiles.keys());
        }),
    ];

    if (view === 'list') {
        list = createList();
        grid.element.replaceWith(list.element);
    }

    void reloadAsync();

    return {
        element,
        reloadAsync: () => reloadAsync(),
        dispose: () => {
            isDisposed = true;
            reload.cancel();
            searchField.dispose();
            document.removeEventListener('keydown', onKeyDown);
            resizeObserver?.disconnect();
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }

            grid.dispose();
            list?.dispose();
            for (const tile of tiles.values()) {
                tile.dispose();
            }

            tiles.clear();
        },
    };
}
