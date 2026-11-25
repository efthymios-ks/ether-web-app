import { UNFINISHED_STATES } from '../../client/clientTypes.js';
import type { FileNote, FileRecord, FileState, ProgressInfo } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { h, setTranslatedAttribute } from '../dom.js';
import { toDisplayString } from '../localization/translations.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';
import type { FileActions } from './fileActions.js';
import { damagedText, describeClientError } from './fileErrors.js';
import { isStoppedFile, skippedText } from './fileStatus.js';

// What every file row shares (§7.6): the actions a file's state allows, from one table, the notes that say why a
// file stopped, and the checkbox of a selectable row. The rows of the session's list (gallery/galleryRow.ts) show
// them, the actions behind one ⋯ sheet (gallery/rowMenu.ts).
// The words come from the translation files; noteFor gives a note in the current language, for code that puts
// labels together itself.

// Names are truncated in the middle past this length, keeping the extension (UI-09).
export const NAME_LENGTH = 44;

export interface RowSelectable {
    pick(record: FileRecord, isShift: boolean): void;
    // Only received files can be picked; a sent row is dimmed while selecting and its tap does nothing.
    canPick(record: FileRecord): boolean;
}

// A row of the session's list.
export interface FileRow {
    readonly element: HTMLElement;
    update(record: FileRecord, progress?: ProgressInfo): void;
    // Live progress for the record the row already shows, also when no state event has arrived for it yet.
    setProgress(progress: ProgressInfo): void;
    setSelection(isSelecting: boolean, isSelected: boolean): void;
    // A thumbnail became ready after the row was drawn.
    refreshThumbnail?(): void;
    // Frees what the row holds, such as a thumbnail's object URL.
    dispose(): void;
}

export interface RowCheck {
    readonly element: HTMLElement;
    readonly isSelecting: boolean;
    // A row that can't be picked keeps the checkbox's room while selecting, with no checkbox to tick.
    set(isSelecting: boolean, isSelected: boolean, name: string, isPickable?: boolean): void;
}

// A 44 px checkbox at the start of a selectable row. Its own click picks the row, with Shift for a range.
export function createRowCheck(onPick: (isShift: boolean) => void): RowCheck {
    const box = h('input', { class: 'file-check-box', attrs: { type: 'checkbox' } });
    const element = h('label', { class: 'file-check', attrs: { hidden: true }, children: [box] });
    let isSelecting = false;
    box.addEventListener('click', event => {
        event.stopPropagation();
        onPick(event.shiftKey);
    });
    // A click on the label's padding reaches the box as its own click; the row must not take it as well.
    element.addEventListener('click', event => event.stopPropagation());

    return {
        element,
        get isSelecting() {
            return isSelecting;
        },
        set: (nextSelecting, isSelected, name, isPickable = true) => {
            isSelecting = nextSelecting;
            element.hidden = !nextSelecting;
            box.disabled = !isPickable;
            box.checked = isPickable && isSelected;
            setTranslatedAttribute(box, 'aria-label', { key: 'transfers.actions.select', params: { name } });
        },
    };
}

const NOTE_TEXT = Object.freeze<Record<FileNote, (peer: string, record: FileRecord) => Translation>>({
    'check-waiting': (peer: string) => ({ key: 'transfers.notes.checkWaiting', params: { name: peer } }),
    'checking': (peer: string) => ({ key: 'transfers.notes.checking', params: { name: peer } }),
    'already-on-peer': (peer: string) => skippedText(peer),
    'data-lost': () => ({ key: 'transfers.notes.dataLost' }),
    'adopted': () => ({ key: 'transfers.notes.adopted' }),
    'restarted': () => ({ key: 'transfers.notes.restarted' }),
    'storage-full': () => ({ key: 'transfers.notes.storageFull' }),
    'partial-expired': () => ({ key: 'transfers.notes.partialExpired' }),
    'declined': (peer: string) => ({ key: 'transfers.notes.declined', params: { name: peer } }),
    'no-space': (peer: string) => ({ key: 'transfers.notes.noSpace', params: { name: peer } }),
    'moved': (peer: string) => ({ key: 'transfers.notes.movedTo', params: { name: peer } }),
    'damaged': (peer: string, record: FileRecord) => damagedText(record.name, peer),
});

export interface RowAction {
    readonly id: string;
    readonly translation: TranslationKey;
    readonly tone?: 'primary' | 'danger';
    when(record: FileRecord, context: AppContext): boolean;
    run(record: FileRecord, actions: FileActions): void;
}

// Where what arrived of a file can be deleted: on the receiver, a file not moving that holds pages; on the sender,
// one resting with pages acknowledged.
const PARTIAL_STATES: Readonly<Record<FileRecord['direction'], readonly FileState[]>> = {
    in: ['paused', 'canceled', 'failed'],
    out: ['paused', 'needs-file'],
};

function hasPartial(record: FileRecord): boolean {
    return PARTIAL_STATES[record.direction].includes(record.state) && (record.pagination?.pagesDone ?? 0) > 0;
}

// Order is the order of the sheet's items.
const ROW_ACTIONS: readonly RowAction[] = [
    {
        id: 'accept',
        translation: 'common.accept',
        tone: 'primary',
        when: record => record.state === 'incoming',
        run: (record, actions) => void actions.acceptAsync(record),
    },
    {
        id: 'decline',
        translation: 'common.decline',
        when: record => record.state === 'incoming',
        run: (record, actions) => void actions.declineAsync(record),
    },
    {
        id: 'pick-again',
        translation: 'transfers.actions.pickAgain',
        tone: 'primary',
        when: record => record.direction === 'out' && record.state === 'needs-file',
        run: (_, actions) => actions.pickAgain(),
    },
    {
        id: 'resume',
        translation: 'common.resume',
        tone: 'primary',
        when: (record, context) => record.state === 'paused' && context.client.state === 'connected',
        run: (record, actions) => void actions.resumeAsync(record),
    },
    {
        id: 'pause',
        translation: 'common.pause',
        when: record => record.state === 'active' || record.state === 'queued',
        run: (record, actions) => void actions.pauseAsync(record),
    },
    // A stopped file with a partial offers Delete partial instead, which does the same.
    {
        id: 'cancel',
        translation: 'common.cancel',
        when: record => UNFINISHED_STATES.includes(record.state)
            && record.state !== 'incoming'
            && !(isStoppedFile(record) && hasPartial(record)),
        run: (record, actions) => void actions.cancelAsync(record),
    },
    {
        id: 'delete',
        translation: 'common.delete',
        tone: 'danger',
        when: record => record.direction === 'in' && record.state === 'done' && record.hasData,
        run: (record, actions) => void actions.deleteReceivedAsync(record),
    },
    {
        id: 'delete-partial',
        translation: 'transfers.actions.deletePartial',
        tone: 'danger',
        when: hasPartial,
        run: (record, actions) => void actions.deletePartialAsync(record),
    },
    {
        id: 'send-again',
        translation: 'transfers.actions.sendAgain',
        when: (record, context) => record.direction === 'out' && record.state === 'done' && context.client.state === 'connected',
        run: (record, actions) => void actions.sendAgainAsync(record),
    },
    {
        id: 'details',
        translation: 'common.details',
        when: record => record.state === 'done',
        run: (record, actions) => actions.details(record),
    },
];

// The actions a record's state allows; a file moved to another device has none, its old record only tells where it went.
export function rowActionsFor(record: FileRecord, context: AppContext): RowAction[] {
    return record.note === 'moved'
        ? []
        : ROW_ACTIONS.filter(action => action.when(record, context));
}

export function progressOf(record: FileRecord, progress?: ProgressInfo): { pagesDone: number; totalPages: number; percent: number } | undefined {
    if (progress != null) {
        return { pagesDone: progress.pagesDone, totalPages: progress.totalPages, percent: progress.percent };
    }

    const pagination = record.pagination;
    if (pagination == null) {
        return undefined;
    }

    const percent = pagination.totalPages === 0 ? 100 : (pagination.pagesDone / pagination.totalPages) * 100;

    return { pagesDone: pagination.pagesDone, totalPages: pagination.totalPages, percent };
}

// The whole percent of a file's pages that are done; a file without pages is all there.
function wholePercent(pagination: { readonly pagesDone: number; readonly totalPages: number }): number {
    return pagination.totalPages === 0 ? 100 : Math.floor((pagination.pagesDone / pagination.totalPages) * 100);
}

// Where a picked-again file resumes, page 1312 of 2048 (64%); nothing for a file without pages.
function resumePoint(record: FileRecord): { done: string; total: string; percent: number } | undefined {
    const pagination = record.pagination;

    return pagination == null
        ? undefined
        : {
            done: String(pagination.pagesDone),
            total: String(pagination.totalPages),
            percent: wholePercent(pagination),
        };
}

// "Stopped at page 1312 of 2048 (64%). What arrived is kept; Resume continues from there."
function stoppedText(record: FileRecord): Translation {
    const point = resumePoint(record);
    if (point == null || record.pagination?.pagesDone === 0) {
        return { key: 'transfers.notes.stoppedEmpty' };
    }

    return { key: 'transfers.notes.stoppedAt', params: point };
}

// §7.4 step 5: "Pick IMG_2231.MOV again to resume from page 1312 of 2048 (64%)."
export function needsFileText(record: FileRecord): Translation {
    const point = resumePoint(record);

    return point == null
        ? { key: 'transfers.notes.pickToResume', params: { name: record.name } }
        : { key: 'transfers.notes.pickToResumeFrom', params: { name: record.name, ...point } };
}

// The old session's records after a move name the device connected now, which received them.
function movedNote(record: FileRecord, context: AppContext): Translation {
    const peer = context.client.peer;

    return peer != null && peer.sessionId !== record.sessionId
        ? NOTE_TEXT.moved(peer.displayName, record)
        : { key: 'transfers.notes.movedElsewhere' };
}

// Why a failed file failed: the client's error in the user's words, or the reason it stored.
function failedNote(record: FileRecord, context: AppContext): DisplayText {
    const error = context.tracker.getError(record);
    if (error != null) {
        return describeClientError(error);
    }

    return record.lastError == null || record.lastError.length === 0
        ? { key: 'transfers.notes.notVerified' }
        : { key: 'transfers.notes.failedWithDetail', params: { detail: record.lastError } };
}

// Why a file stands where it does, for the row's ⋯ sheet, e.g. a damaged copy or the reason it failed.
export function fileNote(record: FileRecord, peer: string, context: AppContext): DisplayText | undefined {
    if (record.note === 'moved') {
        return movedNote(record, context);
    }

    if (record.state === 'needs-file') {
        return needsFileText(record);
    }

    if (isStoppedFile(record)) {
        return stoppedText(record);
    }

    if (record.note != null && record.note !== 'already-on-peer') {
        return NOTE_TEXT[record.note](peer, record);
    }

    if (record.state === 'failed') {
        return failedNote(record, context);
    }

    return undefined;
}

// The note's words in the current language.
export function noteFor(record: FileRecord, peer: string, context: AppContext): string | undefined {
    const note = fileNote(record, peer, context);

    return note == null ? undefined : toDisplayString(note);
}
