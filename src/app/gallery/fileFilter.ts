import type { Direction, FileRecord, GalleryItem } from '../../client/clientTypes.js';
import type { FileCategory } from '../../media/fileCategory.js';
import type { TranslationKey } from '../localization/translationTypes.js';

// The filters of the session's list, set in the View & filter sheet: Show (All, Received or Sent), then the Type
// and Status boxes. Within a group the boxes add up (OR), across groups they narrow (AND), and nothing checked
// shows everything. Received or Sent counts as a filter as much as a box does. Filtering runs over the loaded
// rows, so the client's single-valued filter isn't needed and the list stays virtualised. The Type boxes follow
// the file's category (media/fileCategory.ts), the one its icon shows.

export type FilterStatus = 'not-downloaded' | 'downloaded' | 'failed' | 'sent' | 'not-sent';

// Archives have no box of their own: they count as Other files.
export type FilterType = Exclude<FileCategory, 'archive'>;

// Every file of the session, or only the received or only the sent ones.
export type FilterShow = 'all' | Direction;

export interface FileFilter {
    readonly show: FilterShow;
    readonly types: ReadonlySet<FilterType>;
    readonly statuses: ReadonlySet<FilterStatus>;
}

export interface FilterChoice<Id extends string> {
    readonly id: Id;
    readonly label: TranslationKey;
}

export const EMPTY_FILTER: FileFilter = Object.freeze({
    show: 'all',
    types: new Set<FilterType>(),
    statuses: new Set<FilterStatus>(),
});

export const SHOW_CHOICES: ReadonlyArray<FilterChoice<FilterShow>> = Object.freeze([
    { id: 'all', label: 'lists.view.all' },
    { id: 'in', label: 'lists.view.received' },
    { id: 'out', label: 'lists.view.sent' },
]);

export const TYPE_CHOICES: ReadonlyArray<FilterChoice<FilterType>> = Object.freeze([
    { id: 'image', label: 'lists.filter.types.image' },
    { id: 'video', label: 'lists.filter.types.video' },
    { id: 'audio', label: 'lists.filter.types.audio' },
    { id: 'document', label: 'lists.filter.types.document' },
    { id: 'other', label: 'lists.filter.types.otherFiles' },
]);

const STATUS_LABELS: Readonly<Record<FilterStatus, TranslationKey>> = Object.freeze({
    'not-downloaded': 'lists.filter.statuses.notDownloaded',
    'downloaded': 'lists.filter.statuses.downloaded',
    'failed': 'lists.filter.statuses.failed',
    'sent': 'lists.filter.statuses.sent',
    'not-sent': 'lists.filter.statuses.notSent',
});

// The status boxes Show leaves meaningful, in the sheet's order: both sides' under All, received ones first, with
// Failed once for both; a side's own under Received or Sent.
const SHOWN_STATUSES: Readonly<Record<FilterShow, readonly FilterStatus[]>> = Object.freeze({
    all: ['not-downloaded', 'downloaded', 'failed', 'sent', 'not-sent'],
    in: ['not-downloaded', 'downloaded', 'failed'],
    out: ['sent', 'not-sent', 'failed'],
});

export function statusChoicesFor(show: FilterShow): Array<FilterChoice<FilterStatus>> {
    return SHOWN_STATUSES[show].map(id => ({ id, label: STATUS_LABELS[id] }));
}

// The filter with Show changed, keeping only the status boxes the new side can match.
export function withShow(filter: FileFilter, show: FilterShow): FileFilter {
    const kept = new Set(statusChoicesFor(show).map(choice => choice.id));

    return {
        show,
        types: filter.types,
        statuses: new Set([...filter.statuses].filter(status => kept.has(status))),
    };
}

export function activeCount(filter: FileFilter): number {
    return (filter.show === 'all' ? 0 : 1) + filter.types.size + filter.statuses.size;
}

// The Type and Status boxes only, without Show.
export function boxCount(filter: FileFilter): number {
    return filter.types.size + filter.statuses.size;
}

export function filterTypeOf(category: FileCategory): FilterType {
    return category === 'archive' ? 'other' : category;
}

// What the filter reads of one file.
export interface FilteredFile {
    readonly direction: Direction;
    readonly category: FileCategory;
    readonly status: FilterStatus | undefined;
}

export function matchesFilter(filter: FileFilter, file: FilteredFile): boolean {
    const isShowOk = filter.show === 'all' || filter.show === file.direction;
    const isTypeOk = filter.types.size === 0 || filter.types.has(filterTypeOf(file.category));
    const isStatusOk = filter.statuses.size === 0 || (file.status != null && filter.statuses.has(file.status));

    return isShowOk && isTypeOk && isStatusOk;
}

export function galleryStatusOf(item: GalleryItem): FilterStatus | undefined {
    const statuses: Readonly<Record<GalleryItem['status'], FilterStatus | undefined>> = {
        waiting: undefined,
        receiving: undefined,
        received: 'not-downloaded',
        saved: 'downloaded',
        failed: 'failed',
        queued: 'not-sent',
        sending: 'not-sent',
        sent: 'sent',
    };

    return statuses[item.status];
}

// A file's status for the filter, from its record when it is loaded: a damaged copy counts as Failed.
export function filterStatusOf(item: GalleryItem, record: FileRecord | undefined): FilterStatus | undefined {
    const isDamaged = record != null
        && record.direction === 'in'
        && record.state === 'done'
        && record.note === 'damaged';

    return isDamaged ? 'failed' : galleryStatusOf(item);
}

// What the filter keeps, in the sheet's order, for the "Filtered: Sent · Photos · Failed" line above the list.
export function filterLabels(filter: FileFilter): TranslationKey[] {
    return [
        ...SHOW_CHOICES.filter(choice => choice.id !== 'all' && choice.id === filter.show),
        ...TYPE_CHOICES.filter(choice => filter.types.has(choice.id)),
        ...statusChoicesFor(filter.show).filter(choice => filter.statuses.has(choice.id)),
    ].map(choice => choice.label);
}
