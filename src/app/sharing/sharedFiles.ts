import type { Batch, Peer } from '../../client/clientTypes.js';
import type { ShareInbox, ShareOutcome, SharedFile } from '../../core/shareInbox.js';
import type { AppContext } from '../appContext.js';
import type { ModalHandle } from '../dialogs.js';
import { h, setTranslation } from '../dom.js';
import { peerAvatar } from '../history/sessionStatus.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import { SHARE_FAILED_TEXT, SHARE_FAILED_TITLE } from '../shell/startupGuards.js';
import type { PickedFiles } from '../transfers/pickers.js';
import { batchKey } from '../transfers/transferTracker.js';

// PK-08, PK-09: files shared into Ether from the system's share sheet behave like files the person picked.
// The service worker keeps them in the share inbox; this picks them up at start, when the worker says more came,
// and when the page shows again. Connected, it asks "Send 3 shared files to Pixel 8?" and they go as one batch
// through the same send path as picked files. Not connected, Home shows a card with Discard, and the question comes
// once a device connects. A stored copy goes when its batch has ended, on Discard, or a day after it was shared:
// until its batch ends it stays, so a reload in the middle of the transfer loses nothing, and sending the same
// files again continues where they stopped.

export const SHARE_EXPIRY_MS = 24 * 60 * 60 * 1000;
// How often the question looks again while another dialog is open.
const REVIEW_RETRY_MS = 250;
const HOUR_MS = 60 * 60 * 1000;

const UNREADABLE_TEXT: TranslationKey = 'share.unreadable';
const DISCARD_FAILED_TEXT: TranslationKey = 'share.discardFailed';
export const SHARE_EMPTY_TEXT: TranslationKey = 'share.empty';

export interface SharedFilesOptions {
    readonly context: AppContext;
    readonly inbox: ShareInbox;
    // The send path of picked files; resolves to the batch, or to undefined when nothing was queued.
    readonly sendAsync: (picked: PickedFiles) => Promise<Batch | undefined>;
    // Subscribes to the service worker's word that a share was stored while this page is open.
    readonly onShareReceived?: (handler: () => void) => () => void;
    // True while Home's panel, which holds the card, is on screen.
    readonly isCardShown?: () => boolean;
    // Takes the focus when the card it was on goes away.
    readonly restoreFocus?: () => void;
    readonly now?: () => number;
    readonly expiryMs?: number;
}

export interface SharedFiles {
    // Home's card: "3 files ready to send. Connect to a device to send them."; hidden while nothing waits.
    readonly element: HTMLElement;
    // Looks for shared files, and says how the share that opened this page ended.
    startAsync(outcome?: ShareOutcome): Promise<void>;
    // Clear all data: every stored copy goes, the ones being sent included.
    clearAsync(): Promise<void>;
    dispose(): void;
}

interface OpenPrompt {
    readonly handle: ModalHandle;
    readonly message: HTMLElement;
    readonly connectionId: string;
}

interface Declined {
    readonly connectionId: string;
    readonly ids: ReadonlySet<string>;
}

function totalBytes(files: readonly SharedFile[]): number {
    return files.reduce((total, file) => total + file.size, 0);
}

// Every sentence below is one translation with its values, so each language words it whole.

// "24 hours", as a value of the sentences about the time a shared file waits.
function hoursText(expiryMs: number): Translation {
    return { key: 'share.hours', params: { count: Math.round(expiryMs / HOUR_MS) } };
}

export function sharedPromptTitle(count: number, peerName: string): Translation {
    return { key: 'share.promptTitle', params: { count, name: peerName } };
}

// One file is named; several show their size together.
export function sharedPromptMessage(files: readonly SharedFile[]): Translation {
    const size = { size: totalBytes(files) };
    const first = files[0];

    return files.length === 1 && first != null
        ? { key: 'share.promptFile', params: { file: first.name, size } }
        : { key: 'share.promptSize', params: { size } };
}

export function sharedCardText(count: number, peerName?: string): Translation {
    return peerName == null
        ? { key: 'share.waiting', params: { count } }
        : { key: 'share.ready', params: { count, name: peerName } };
}

export function sharedCardNote(files: readonly SharedFile[], expiryMs: number = SHARE_EXPIRY_MS): Translation {
    return { key: 'share.note', params: { size: { size: totalBytes(files) }, hours: hoursText(expiryMs) } };
}

export function sharedDiscardedText(count: number): Translation {
    return { key: 'share.discarded', params: { count } };
}

export function sharedExpiredText(count: number, expiryMs: number = SHARE_EXPIRY_MS): Translation {
    return { key: 'share.expired', params: { count, hours: hoursText(expiryMs) } };
}

function setHidden(element: HTMLElement, isHidden: boolean): void {
    if (element.hidden !== isHidden) {
        element.hidden = isHidden;
    }
}

function setDisabled(button: HTMLButtonElement, isDisabled: boolean): void {
    if (button.disabled !== isDisabled) {
        button.disabled = isDisabled;
    }
}

export function createSharedFiles(options: SharedFilesOptions): SharedFiles {
    const { context, inbox } = options;
    const { client, dialogs, logger } = context;
    const now = options.now ?? (() => Date.now());
    const expiryMs = options.expiryMs ?? SHARE_EXPIRY_MS;
    // The stored copies of each batch that is on its way, by session and batch.
    const handed = new Map<string, readonly string[]>();
    // The files this page has seen waiting, and the ones it has said expired.
    const known = new Set<string>();
    const reported = new Set<string>();
    let waiting: SharedFile[] = [];
    let declined: Declined | undefined;
    let prompt: OpenPrompt | undefined;
    let isBusy = false;
    let isDisposed = false;
    let reviewTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let loading: Promise<void> = Promise.resolve();

    const text = h('p', { class: 'prompt-text' });
    const note = h('p', { class: 'prompt-note' });
    const discardButton = h('button', {
        class: 'button',
        translation: 'share.discard',
        attrs: { type: 'button' },
        dataset: { action: 'discard-shared' },
        on: { click: () => void discardAsync() },
    });
    const sendButton = h('button', {
        class: 'button button-primary',
        translation: 'common.send',
        attrs: { type: 'button' },
        dataset: { action: 'send-shared' },
        on: { click: () => void sendAsync() },
    });
    const element = h('section', {
        class: 'shared-files prompt-card card',
        attrs: { hidden: true },
        translatedAttrs: { 'aria-label': 'share.label' },
        children: [text, note, h('div', { class: 'prompt-actions', children: [discardButton, sendButton] })],
    });

    const connectedPeer = (): Peer | undefined => (client.state === 'connected' ? client.peer : undefined);

    const render = (): void => {
        const peer = connectedPeer();
        setHidden(element, waiting.length === 0);
        if (waiting.length === 0) {
            return;
        }

        setTranslation(text, sharedCardText(waiting.length, peer?.displayName));
        setTranslation(note, sharedCardNote(waiting, expiryMs));
        setHidden(sendButton, peer == null);
        setDisabled(sendButton, isBusy);
        setDisabled(discardButton, isBusy);
    };

    const closePrompt = (): void => {
        const open = prompt;
        prompt = undefined;
        open?.handle.close();
    };

    // Not now: this connection isn't asked about these files again; Home's card still offers Send and Discard.
    const noteDeclined = (connectionId: string): void => {
        declined = { connectionId, ids: new Set(waiting.map(file => file.id)) };
    };

    const isDeclinedBy = (peer: Peer): boolean => declined?.connectionId === peer.connectionId
        && waiting.every(file => declined?.ids.has(file.id) === true);

    // More files can arrive while the question is open: its words change in place, the buttons stay.
    const updatePrompt = (open: OpenPrompt, peer: Peer): void => {
        const title = open.handle.element.querySelector<HTMLElement>('.dialog-title');
        if (title != null) {
            setTranslation(title, sharedPromptTitle(waiting.length, peer.displayName));
        }

        setTranslation(open.message, sharedPromptMessage(waiting));
    };

    const openPrompt = (peer: Peer): void => {
        const message = h('p', { class: 'dialog-message' });
        const notNowButton = h('button', {
            class: 'button',
            translation: 'share.notNow',
            attrs: { type: 'button' },
            dataset: { answer: 'not-now' },
            on: {
                click: () => {
                    noteDeclined(peer.connectionId);
                    closePrompt();
                    render();
                },
            },
        });
        const confirmButton = h('button', {
            class: 'button button-primary',
            translation: 'common.send',
            attrs: { type: 'button' },
            dataset: { answer: 'send' },
            on: { click: () => void sendAsync() },
        });
        const handle = dialogs.openModal({
            title: sharedPromptTitle(waiting.length, peer.displayName),
            icon: peerAvatar(peer.displayName, peer.platform),
            content: h('div', {
                class: 'dialog-body',
                children: [
                    message,
                    h('div', {
                        class: 'dialog-actions',
                        dataset: { layout: 'row' },
                        children: [notNowButton, confirmButton],
                    }),
                ],
            }),
            // Escape and the backdrop mean Not now.
            onDismiss: () => {
                prompt = undefined;
                noteDeclined(peer.connectionId);
                render();
            },
            initialFocus: confirmButton,
        });
        handle.element.dataset.prompt = 'shared';
        prompt = { handle, message, connectionId: peer.connectionId };
        updatePrompt(prompt, peer);
    };

    const reviewLater = (delayMs: number): void => {
        clearTimeout(reviewTimer);
        reviewTimer = setTimeout(review, delayMs);
    };

    // Brings the card up to date, and opens, updates or closes the question.
    function review(): void {
        if (isDisposed) {
            return;
        }

        render();
        const peer = connectedPeer();
        if (waiting.length === 0 || peer == null) {
            closePrompt();

            return;
        }

        if (prompt != null && prompt.connectionId === peer.connectionId) {
            updatePrompt(prompt, peer);

            return;
        }

        closePrompt();
        if (isBusy || isDeclinedBy(peer)) {
            return;
        }

        // Never over another dialog: the Restore prompt and the receive dialog are answered first.
        if (dialogs.openCount > 0) {
            reviewLater(REVIEW_RETRY_MS);

            return;
        }

        openPrompt(peer);
    }

    const scheduleExpiry = (): void => {
        clearTimeout(expiryTimer);
        const oldest = waiting.reduce((earliest, file) => Math.min(earliest, file.sharedAt), Number.POSITIVE_INFINITY);
        if (Number.isFinite(oldest)) {
            expiryTimer = setTimeout(() => void refreshAsync(), Math.max(0, oldest + expiryMs - now()) + 1);
        }
    };

    const loadAsync = async (): Promise<void> => {
        if (isDisposed) {
            return;
        }

        let stored: SharedFile[];
        try {
            stored = await inbox.listAsync();
        } catch (error) {
            logger.warn('store', 'shared files could not be listed', { error });

            return;
        }

        const onTheirWay = new Set([...handed.values()].flat());
        const unsent = stored.filter(file => !onTheirWay.has(file.id));
        const expired = unsent.filter(file => now() - file.sharedAt >= expiryMs);
        // Said once, also when a copy couldn't be deleted and is found again.
        const lapsed = expired.filter(file => !reported.has(file.id));
        if (lapsed.length > 0) {
            for (const file of lapsed) {
                reported.add(file.id);
            }

            logger.info('store', 'shared files expired', { count: lapsed.length });
            dialogs.toast(sharedExpiredText(lapsed.length, expiryMs));
        }

        if (expired.length > 0) {
            await inbox.removeAsync(expired.map(file => file.id))
                .catch(error => logger.warn('store', 'expired shared files could not be deleted', { error }));
        }

        waiting = unsent.filter(file => !expired.includes(file));
        const arrived = waiting.filter(file => !known.has(file.id));
        for (const file of arrived) {
            known.add(file.id);
        }

        scheduleExpiry();
        review();
        // The card is on Home; anywhere else, a toast says the files wait there.
        if (arrived.length > 0 && connectedPeer() == null && options.isCardShown?.() === false) {
            dialogs.toast(sharedCardText(waiting.length));
        }
    };

    // One read at a time, each seeing what the one before it left.
    function refreshAsync(): Promise<void> {
        loading = loading.then(loadAsync, loadAsync);

        return loading;
    }

    const readWaitingAsync = async (): Promise<Array<{ readonly id: string; readonly file: File }>> => {
        const read: Array<{ readonly id: string; readonly file: File }> = [];
        for (const item of waiting) {
            const file = await inbox.readAsync(item.id);
            if (file != null) {
                read.push({ id: item.id, file });
            }
        }

        return read;
    };

    async function sendAsync(): Promise<void> {
        const peer = connectedPeer();
        if (isBusy || peer == null || waiting.length === 0) {
            return;
        }

        closePrompt();
        isBusy = true;
        render();
        try {
            const read = await readWaitingAsync();
            if (read.length === 0) {
                throw new Error('No stored copy could be read');
            }

            const files = read.map(item => item.file);
            const batch = await options.sendAsync({ files, relativePaths: files.map(() => undefined) });
            if (batch == null) {
                // The send path said why; the card keeps the files, and this connection isn't asked again.
                noteDeclined(peer.connectionId);

                return;
            }

            const ids = read.map(item => item.id);
            handed.set(batchKey(peer.sessionId, batch.batchId), ids);
            waiting = waiting.filter(file => !ids.includes(file.id));
            logger.info('xfer', 'shared files queued', { count: ids.length, batchId: batch.batchId });
        } catch (error) {
            logger.warn('store', 'shared files could not be read', { error });
            dialogs.toast({ key: UNREADABLE_TEXT }, { tone: 'fail' });
            noteDeclined(peer.connectionId);
        } finally {
            isBusy = false;
            await refreshAsync();
        }
    }

    async function discardAsync(): Promise<void> {
        if (isBusy || waiting.length === 0) {
            return;
        }

        const ids = waiting.map(file => file.id);
        const hadFocus = element.contains(document.activeElement);
        closePrompt();
        isBusy = true;
        render();
        try {
            await inbox.removeAsync(ids);
            logger.info('store', 'shared files discarded', { count: ids.length });
            dialogs.toast(sharedDiscardedText(ids.length), { tone: 'ok' });
        } catch (error) {
            logger.warn('store', 'shared files could not be discarded', { error });
            dialogs.toast({ key: DISCARD_FAILED_TEXT }, { tone: 'fail' });
        } finally {
            isBusy = false;
            await refreshAsync();
            if (hadFocus && waiting.length === 0) {
                options.restoreFocus?.();
            }
        }
    }

    const onVisibilityChange = (): void => {
        if (document.visibilityState === 'visible') {
            void refreshAsync();
        }
    };

    const unsubscribers = [
        // After the events of the same turn, so a Restore prompt that comes with the connection is open first.
        client.on('state', () => reviewLater(0)),
        client.on('peer', () => reviewLater(0)),
        // A batch is over once every file of it has an end: sent, skipped, failed or cancelled.
        client.on('batch-progress', progress => {
            const key = batchKey(progress.sessionId, progress.batchId);
            const ids = handed.get(key);
            const isOver = progress.done + progress.failed + progress.canceled >= progress.total;
            if (ids == null || progress.direction !== 'out' || !isOver) {
                return;
            }

            handed.delete(key);
            void inbox.removeAsync(ids)
                .catch(error => logger.warn('store', 'sent shared files could not be deleted', { error }));
        }),
        options.onShareReceived?.(() => void refreshAsync()) ?? (() => undefined),
    ];
    document.addEventListener('visibilitychange', onVisibilityChange);

    return {
        element,
        startAsync: async outcome => {
            if (outcome === 'failed') {
                // Not awaited: start-up carries on while the note stays until dismissed.
                void dialogs.alertAsync({ title: SHARE_FAILED_TITLE, message: SHARE_FAILED_TEXT });
            }

            if (outcome === 'empty') {
                dialogs.toast({ key: SHARE_EMPTY_TEXT }, { tone: 'warn' });
            }

            await refreshAsync();
        },
        clearAsync: async () => {
            handed.clear();
            declined = undefined;
            closePrompt();
            await inbox.clearAsync();
            await refreshAsync();
        },
        dispose: () => {
            isDisposed = true;
            clearTimeout(reviewTimer);
            clearTimeout(expiryTimer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }

            closePrompt();
        },
    };
}
