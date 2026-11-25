import { UNFINISHED_STATES } from '../../client/clientTypes.js';
import type { Direction, FileRecord, FileState, ProgressInfo } from '../../client/clientTypes.js';
import type { Translation, TranslationKey, TranslationText } from '../localization/translationTypes.js';

// Every file's status as a word with a status colour, never colour alone: Not sent yet → Sending → Sent on the
// sending side, Waiting → Receiving → Received on the receiving side, and Paused, Stopped, Needs picking again,
// Failed and Cancelled where they apply. A re-sent file the other device already has is checked by its full
// hash ("Waiting to check", then "Checking…" one file at a time) and then skipped ("Skipped · already on <peer>", note 'already-on-peer').
// The session's list shows only the exceptions (exceptionStatus): the plain end of a transfer goes unsaid.
// The words come from the translation files, as a translation that follows the language on the page.

export type StatusTone = 'muted' | 'accent' | 'ok' | 'warn' | 'fail';

export interface FileStatus {
    readonly translation: TranslationText;
    readonly tone: StatusTone;
    // Pages are moving: the row shows its own bar.
    readonly isMoving: boolean;
}

export type ListStatus = Pick<FileStatus, 'translation' | 'tone'>;

// The word screen readers hear for which way a file went, in a row's or a tile's name; the screen shows an arrow.
export const DIRECTION_WORDS: Readonly<Record<Direction, TranslationKey>> = Object.freeze({
    in: 'lists.row.received',
    out: 'lists.row.sent',
});

// Stopped with its batch, on either device: what arrived is kept, and only Resume moves it again.
export function isStoppedFile(record: Pick<FileRecord, 'state' | 'pausedBy'>): boolean {
    return record.state === 'paused' && record.pausedBy === 'stop';
}

export function isSkipped(record: FileRecord): boolean {
    return record.state === 'done' && record.note === 'already-on-peer';
}

export function skippedText(peerName: string): Translation {
    return { key: 'transfers.status.skipped', params: { name: peerName } };
}

function shown(translation: TranslationText, tone: StatusTone, isMoving = false): FileStatus {
    return { translation, tone, isMoving };
}

function listed(translation: TranslationText, tone: StatusTone): ListStatus {
    return { translation, tone };
}

const STATE_WORDS: Readonly<Record<FileState, { readonly out: TranslationKey; readonly in: TranslationKey }>> = {
    'queued': { out: 'transfers.status.notSentYet', in: 'transfers.status.waiting' },
    'offered': { out: 'transfers.status.notSentYet', in: 'transfers.status.waiting' },
    'incoming': { out: 'transfers.status.waiting', in: 'transfers.status.waiting' },
    'active': { out: 'transfers.status.sending', in: 'transfers.status.receiving' },
    'verifying': { out: 'transfers.status.sending', in: 'transfers.status.receiving' },
    'paused': { out: 'transfers.status.paused', in: 'transfers.status.paused' },
    'needs-file': { out: 'transfers.status.needsPicking', in: 'transfers.status.needsPicking' },
    'done': { out: 'transfers.status.sent', in: 'transfers.status.received' },
    'failed': { out: 'transfers.status.failed', in: 'transfers.status.failed' },
    'canceled': { out: 'transfers.status.cancelled', in: 'transfers.status.cancelled' },
};

const STATE_TONES: Readonly<Record<FileState, StatusTone>> = {
    'queued': 'muted',
    'offered': 'muted',
    'incoming': 'muted',
    'active': 'accent',
    'verifying': 'accent',
    'paused': 'warn',
    'needs-file': 'warn',
    'done': 'ok',
    'failed': 'fail',
    'canceled': 'muted',
};

export function fileStatus(record: FileRecord, peerName: string): FileStatus {
    if (record.note === 'moved') {
        return shown('transfers.status.moved', 'muted');
    }

    if (isSkipped(record)) {
        return shown(skippedText(peerName), 'muted');
    }

    if (record.note === 'check-waiting' && UNFINISHED_STATES.includes(record.state)) {
        return shown('transfers.status.waitingToCheck', 'muted');
    }

    if (record.note === 'checking' && UNFINISHED_STATES.includes(record.state)) {
        return shown('transfers.status.checking', 'accent');
    }

    if (isStoppedFile(record)) {
        return shown('transfers.status.stopped', 'warn');
    }

    if (record.state === 'done' && record.direction === 'in' && record.note === 'damaged') {
        return shown('transfers.status.damaged', 'fail');
    }

    const isMoving = record.state === 'active' || record.state === 'verifying';

    return shown(STATE_WORDS[record.state][record.direction], STATE_TONES[record.state], isMoving);
}

// A finished file in the session's list: Sent or Skipped on the sending side, and on the receiving
// side whether it was downloaded yet.
function finishedStatus(record: FileRecord, peerName: string): ListStatus {
    if (record.note === 'moved') {
        return listed('transfers.status.moved', 'muted');
    }

    if (record.state === 'failed') {
        return listed('transfers.status.failed', 'fail');
    }

    if (record.state === 'canceled') {
        return listed('transfers.status.cancelled', 'muted');
    }

    if (record.direction === 'out') {
        return isSkipped(record)
            ? listed(skippedText(peerName), 'muted')
            : listed('transfers.status.sent', 'ok');
    }

    if (record.note === 'damaged') {
        return listed('transfers.status.damaged', 'fail');
    }

    if (!record.hasData) {
        return listed('transfers.status.deletedFromApp', 'muted');
    }

    return record.savedAt == null
        ? listed('transfers.status.notDownloaded', 'warn')
        : listed('transfers.status.downloaded', 'ok');
}

// What the session's list, rows and tiles alike, says about a file: its transfer while unfinished,
// what became of it once finished.
export function listStatus(record: FileRecord, peerName: string): ListStatus {
    return UNFINISHED_STATES.includes(record.state)
        ? fileStatus(record, peerName)
        : finishedStatus(record, peerName);
}

// The plain end of a transfer, which the lists leave unsaid: Sent on the sending side, and Not downloaded yet
// on the receiving side.
export function isPlainFinish(record: FileRecord): boolean {
    if (record.state !== 'done' || record.note === 'moved') {
        return false;
    }

    return record.direction === 'out'
        ? !isSkipped(record)
        : record.hasData && record.note !== 'damaged' && record.savedAt == null;
}

// A received file still in the app that was downloaded in a ZIP: a ✓ on its tile.
export function isDownloaded(record: FileRecord): boolean {
    return record.direction === 'in'
        && record.state === 'done'
        && record.hasData
        && record.note !== 'damaged'
        && record.note !== 'moved'
        && record.savedAt != null;
}

// The status a row of the list shows: only the exceptions, so Failed, Damaged, Skipped, Paused, Stopped or
// Not sent yet stand out, and nothing at the plain end of a transfer.
export function exceptionStatus(record: FileRecord, peerName: string): ListStatus | undefined {
    return isPlainFinish(record) ? undefined : listStatus(record, peerName);
}

export interface ShownProgress {
    readonly pagesDone: number;
    readonly totalPages: number;
    readonly percent: number;
}

// The bar never goes backwards: after a resume the first events may count from an older page, so a row keeps
// the furthest it has shown for the same file. Only a real restart (`restarted`, `data-lost`) starts over.
export function createProgressMemory(): { show(record: FileRecord, next: ShownProgress | undefined): ShownProgress | undefined } {
    let key = '';
    let note: FileRecord['note'];
    let furthest: ShownProgress | undefined;

    return {
        show: (record, next) => {
            const recordKey = `${record.sessionId}:${record.direction}:${record.fileId}`;
            const isNewRestart = record.note !== note && (record.note === 'restarted' || record.note === 'data-lost');
            if (recordKey !== key || isNewRestart) {
                key = recordKey;
                furthest = undefined;
            }

            note = record.note;

            if (next == null) {
                return furthest;
            }

            if (furthest == null || next.percent >= furthest.percent) {
                furthest = next;
            }

            return furthest;
        },
    };
}

export function percentOf(progress: Pick<ProgressInfo, 'percent'>): number {
    return Math.min(100, Math.max(0, progress.percent));
}
