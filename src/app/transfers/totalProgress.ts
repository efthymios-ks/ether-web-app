import type { BatchRecord, FileRecord } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { h, setDisplayText, setTranslatedAttribute, setTranslation } from '../dom.js';
import { formatClock, formatPercent, formatTimeLeft } from '../format.js';
import type { LiveRate } from '../format.js';
import { ICONS } from '../icons.js';
import { onLanguageChange } from '../localization/translations.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';
import { createDebounce } from '../throttle.js';
import {
    countParts,
    createBatchState,
    isMovingOrWaiting,
    joinParts,
    resumeBatchesAsync,
    stopBatchesAsync,
} from './batchState.js';
import type { BatchState, BatchTotals } from './batchState.js';
import { peerNameFor } from './fileErrors.js';
import { isStoppedFile } from './fileStatus.js';

// The session's Total progress (§4.5), floating at the bottom left over the page while batches show. Collapsed it
// is a small ring with the percent inside: accent while files move, orange once stopped, green with a ✓ once
// finished. A tap anywhere on it opens or closes it; opening slides three short lines out to the right of the ring,
// which stays in place: the title with the elapsed time, the bytes with the speed, and the time left. Beside them
// sit Stop while files move, Resume and Done once stopped, and Done once finished; each does only its own action.
// Stop keeps what arrived on both devices. A batch that ran during this page run stays until Done (the tracker
// remembers which), and so does a stopped one, also after a reload, so its outcome can be read after the fact.
// The rows of the list show each file's own progress. Its words follow the language; the percent and the time left
// are drawn again on a switch.

export interface TotalProgressOptions {
    readonly context: AppContext;
    readonly sessionId: string;
    // Done took the Total away: focus goes on from there.
    readonly onGone?: () => void;
}

export interface TotalProgress {
    readonly element: HTMLElement;
    // Kept out of the way while files are being selected, whatever it shows.
    setHidden(isHidden: boolean): void;
    reloadAsync(): Promise<void>;
    dispose(): void;
}

interface Totals extends Omit<BatchTotals, 'rate'> {
    readonly rate?: LiveRate;
}

// What it shows: files moving or waiting, nothing moving with some files stopped, or everything ended.
type TotalMode = 'moving' | 'stopped' | 'finished';

const TOTAL_TITLES: Readonly<Record<TotalMode, TranslationKey>> = Object.freeze({
    moving: 'transfers.total.title',
    stopped: 'transfers.total.stopped',
    finished: 'transfers.total.finished',
});

const CLOCK_INTERVAL_MS = 1000;
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

let drawerCounter = 0;

function setText(element: HTMLElement, text: string): void {
    if (element.textContent !== text) {
        element.textContent = text;
    }
}

function setHidden(element: HTMLElement, isHidden: boolean): void {
    if (element.hidden !== isHidden) {
        element.hidden = isHidden;
    }
}

function setData(element: HTMLElement, name: string, value: string): void {
    if (element.dataset[name] !== value) {
        element.dataset[name] = value;
    }
}

function batchFilesKey(direction: string, batchId: string): string {
    return `${direction}:${batchId}`;
}

// Several batches moving at once share the link: their rates add up, and the time left follows from the sum.
function combinedRate(rates: readonly LiveRate[], bytesLeft: number): LiveRate | undefined {
    if (rates.length <= 1) {
        return rates[0];
    }

    const bytesPerSecond = rates.reduce((sum, rate) => sum + rate.bytesPerSecond, 0);

    return {
        bytesPerSecond,
        ...(bytesPerSecond > 0 ? { secondsLeft: bytesLeft / bytesPerSecond } : {}),
        stalled: rates.every(rate => rate.stalled === true),
    };
}

function combine(list: readonly BatchTotals[]): Totals {
    const sum = (pick: (totals: BatchTotals) => number): number => list.reduce((total, item) => total + pick(item), 0);
    const bytesDone = sum(item => item.bytesDone);
    const totalBytes = sum(item => item.totalBytes);
    const rate = combinedRate(list.flatMap(item => (item.rate == null ? [] : [item.rate])), totalBytes - bytesDone);

    return {
        total: sum(item => item.total),
        done: sum(item => item.done),
        saved: sum(item => item.saved),
        failed: sum(item => item.failed),
        canceled: sum(item => item.canceled),
        stopped: sum(item => item.stopped),
        skipped: sum(item => item.skipped),
        bytesDone,
        totalBytes,
        ...(rate == null ? {} : { rate }),
    };
}

// "12 of 24 done · 2 skipped · 3 downloaded · 1 failed · 1 cancelled · 2 stopped": the counts that apply, for
// screen readers once the transfer ends.
function countsText(totals: Totals, downloaded: number | undefined): Translation {
    const done: Translation = { key: 'transfers.total.done', params: { count: totals.done, total: totals.total } };

    return joinParts(done, countParts([
        [totals.skipped, 'transfers.counts.skipped'],
        [downloaded, 'transfers.counts.downloaded'],
        [totals.failed, 'transfers.counts.failed'],
        [totals.canceled, 'transfers.counts.cancelled'],
        [totals.stopped, 'transfers.counts.stopped'],
    ]));
}

// The ring: a track and an arc that fills with the percent (the stylesheet draws it from --ring, 0 to 100).
function createRingSvg(): SVGSVGElement {
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const name of ['total-ring-track', 'total-ring-fill']) {
        const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
        circle.setAttribute('class', name);
        circle.setAttribute('cx', '24');
        circle.setAttribute('cy', '24');
        circle.setAttribute('r', '20');
        circle.setAttribute('pathLength', '100');
        svg.append(circle);
    }

    return svg;
}

export function createTotalProgress(options: TotalProgressOptions): TotalProgress {
    const { context, sessionId } = options;
    const { client, tracker } = context;
    const drawerId = `total-drawer-${++drawerCounter}`;
    const ringValue = h('span', { class: 'total-ring-value', attrs: { 'aria-hidden': 'true' } });
    const ring = h('button', {
        class: 'total-ring',
        dataset: { action: 'toggle-total' },
        attrs: { 'type': 'button', 'aria-expanded': 'false', 'aria-controls': drawerId },
        children: [h('span', { class: 'total-ring-svg', children: [createRingSvg()] }), ringValue],
    });
    const totalTitle = h('span', { class: 'total-title' });
    const totalClock = h('span', { class: 'total-clock' });
    const totalBytes = h('p', { class: 'total-bytes' });
    const totalLeft = h('p', { class: 'total-left' });
    const actionButton = (
        action: string,
        label: TranslationKey,
        icon: string,
        className = 'button',
    ): HTMLButtonElement => h('button', {
        class: className,
        dataset: { action },
        attrs: { type: 'button' },
        children: [
            h('span', { class: 'button-icon', html: icon, attrs: { 'aria-hidden': 'true' } }),
            h('span', { class: 'button-label', translation: label }),
        ],
    });
    const stopButton = actionButton('stop-all', 'common.stop', ICONS.stop);
    const resumeButton = actionButton('resume-all', 'common.resume', ICONS.play, 'button button-primary');
    const doneButton = actionButton('done-batches', 'common.done', ICONS.check, 'button button-quiet total-done');
    const totalActions = h('div', {
        class: 'total-actions',
        children: [stopButton, resumeButton, doneButton],
    });
    const drawer = h('div', {
        class: 'total-drawer',
        attrs: { id: drawerId },
        children: [
            h('div', {
                class: 'total-details',
                children: [
                    h('p', { class: 'total-heading', children: [totalTitle, ' ', totalClock] }),
                    totalBytes,
                    totalLeft,
                ],
            }),
            totalActions,
        ],
    });
    // Screen readers hear when the transfer finishes or stops, not every percent on the way.
    const totalStatus = h('p', { class: 'total-status', attrs: { role: 'status' } });
    const card = h('section', {
        class: 'transfer-total',
        dataset: { expanded: 'false' },
        translatedAttrs: { 'aria-label': 'transfers.total.title' },
        children: [ring, drawer, totalStatus],
    });
    const element = h('div', { class: 'total-float', attrs: { hidden: true }, children: [card] });

    const states = new Map<string, BatchState>();
    // When each shown batch stopped running, for the Finished and Stopped durations; set again if it runs again.
    const endedAt = new Map<string, number>();
    // What it last showed: only a transfer seen moving here is announced as finished or stopped.
    let lastMode: TotalMode = 'finished';
    let isSuppressed = false;
    let isDisposed = false;
    let clock: ReturnType<typeof setInterval> | undefined;

    const isConnectedHere = (): boolean => client.state === 'connected' && client.peer?.sessionId === sessionId;

    const setExpanded = (isExpanded: boolean): void => {
        setData(card, 'expanded', String(isExpanded));
        ring.setAttribute('aria-expanded', String(isExpanded));
    };

    const startClock = (): void => {
        clock ??= setInterval(() => renderTotal(), CLOCK_INTERVAL_MS);
    };

    const stopClock = (): void => {
        if (clock != null) {
            clearInterval(clock);
            clock = undefined;
        }
    };

    const elapsedSeconds = (considered: readonly BatchState[], isFinished: boolean): number => {
        const starts = considered.map(state => tracker.markBatchStarted(sessionId, state.batchId));
        const start = Math.min(...starts);
        const end = isFinished
            ? Math.max(...considered.map(state => endedAt.get(state.batchId) ?? Date.now()))
            : Date.now();

        return Math.max(0, (end - start) / 1000);
    };

    // The third line: time left while files move, or how to go on once they are stopped.
    const leftText = (mode: TotalMode, rate: LiveRate, isMeasured: boolean): DisplayText => {
        const isConnected = isConnectedHere();
        if (mode === 'finished') {
            return '';
        }

        if (mode === 'stopped') {
            return isConnected
                ? { key: 'transfers.total.keptResume' }
                : { key: 'transfers.total.keptConnect', params: { name: peerNameFor(context, sessionId) } };
        }

        if (!isConnected || rate.stalled === true) {
            return { key: 'common.time.waitingForConnection' };
        }

        return isMeasured ? formatTimeLeft(rate.secondsLeft) : { key: 'common.time.estimating' };
    };

    // The ring and its words follow the batches still moving, or, once none is, all the shown ones as Stopped or
    // Finished.
    function renderTotal(): void {
        const shown = [...states.values()];
        setHidden(element, isSuppressed || shown.length === 0);
        if (shown.length === 0) {
            stopClock();

            return;
        }

        for (const state of shown) {
            if (state.isRunning) {
                endedAt.delete(state.batchId);
            } else if (!endedAt.has(state.batchId)) {
                endedAt.set(state.batchId, state.batch.finishedAt ?? Date.now());
            }
        }

        const running = shown.filter(state => state.isRunning);
        const isStopped = running.length === 0 && shown.some(state => state.isStopped);
        const mode: TotalMode = running.length > 0 ? 'moving' : isStopped ? 'stopped' : 'finished';
        const isMoving = mode === 'moving';
        const considered = isMoving ? running : shown;
        const totals = combine(considered.map(state => state.totals()));
        const percent = totals.totalBytes === 0
            ? (mode === 'finished' ? 100 : 0)
            : Math.min(100, (totals.bytesDone / totals.totalBytes) * 100);
        const receiving = considered.filter(state => state.batch.direction === 'in');
        const downloaded = receiving.length === 0
            ? undefined
            : receiving.reduce((sum, state) => sum + state.totals().saved, 0);
        const isConnected = isConnectedHere();
        const percentText = formatPercent(percent);

        setData(card, 'mode', mode);
        setData(card, 'finished', String(mode === 'finished'));
        setData(card, 'stopped', String(mode === 'stopped'));
        ring.style.setProperty('--ring', String(Math.floor(percent)));
        if (mode === 'finished') {
            if (ringValue.dataset.shows !== 'check') {
                ringValue.dataset.shows = 'check';
                ringValue.innerHTML = ICONS.check;
            }
        } else {
            ringValue.dataset.shows = 'percent';
            setText(ringValue, percentText);
        }

        const ringLabel: Translation = {
            key: 'transfers.total.ringLabel',
            params: { title: { key: TOTAL_TITLES[mode] }, percent: percentText },
        };
        setTranslatedAttribute(ring, 'aria-label', mode === 'finished' ? TOTAL_TITLES.finished : ringLabel);
        setTranslation(totalTitle, TOTAL_TITLES[mode]);
        setText(totalClock, `(${formatClock(elapsedSeconds(considered, !isMoving))})`);
        const rate = totals.rate ?? { bytesPerSecond: 0 };
        const isWaiting = !isConnected || rate.stalled === true;
        const isMeasured = isMoving && !isWaiting && rate.bytesPerSecond > 0;
        const bytes = { done: { size: totals.bytesDone }, total: { size: totals.totalBytes } };
        setTranslation(totalBytes, isMeasured
            ? { key: 'transfers.total.bytesWithSpeed', params: { ...bytes, speed: { speed: rate.bytesPerSecond } } }
            : { key: 'transfers.total.bytes', params: bytes });
        setDisplayText(totalLeft, leftText(mode, rate, isMeasured));
        setHidden(totalLeft, mode === 'finished');
        setHidden(stopButton, !isMoving);
        setHidden(resumeButton, mode !== 'stopped' || !isConnected);
        setHidden(doneButton, isMoving);
        if (mode !== lastMode) {
            const announced: Translation = {
                key: 'transfers.total.announce',
                params: { title: { key: TOTAL_TITLES[mode] }, counts: countsText(totals, downloaded) },
            };
            if (lastMode === 'moving') {
                setTranslation(totalStatus, announced);
                if (mode === 'finished') {
                    context.sound.play();
                }
            } else {
                setDisplayText(totalStatus, '');
            }
        }

        lastMode = mode;

        if (isMoving) {
            startClock();
        } else {
            stopClock();
        }
    }

    const showBatches = (batches: readonly BatchRecord[], filesOf: ReadonlyMap<string, FileRecord[]>): void => {
        const wanted = new Set(batches.map(batch => batch.batchId));
        for (const batchId of states.keys()) {
            if (!wanted.has(batchId)) {
                states.delete(batchId);
                endedAt.delete(batchId);
            }
        }

        for (const batch of batches) {
            const files = filesOf.get(batchFilesKey(batch.direction, batch.batchId)) ?? [];
            const state = states.get(batch.batchId) ?? createBatchState(context, batch);
            state.update(batch);
            state.setFiles(files);
            states.set(batch.batchId, state);
        }
    };

    const reloadAsync = async (): Promise<void> => {
        const [batches, stored] = await Promise.all([
            client.listBatchesAsync(sessionId),
            client.listFilesAsync({ sessionId }),
        ]);
        if (isDisposed) {
            return;
        }

        const records = stored.map(record => tracker.getRecord(record) ?? record);
        const filesOf = new Map<string, FileRecord[]>();
        for (const record of records) {
            if (record.batchId != null) {
                const key = batchFilesKey(record.direction, record.batchId);
                filesOf.set(key, [...(filesOf.get(key) ?? []), record]);
            }
        }

        // A batch waiting for this device's answer has nothing to show yet: the receive dialog asks first.
        const pending = new Set(tracker.pendingBatchesFor(sessionId).map(batch => batch.batchId));
        const shown = batches
            .filter(batch => {
                if (pending.has(batch.batchId)) {
                    return false;
                }

                const files = filesOf.get(batchFilesKey(batch.direction, batch.batchId)) ?? [];
                if (files.some(isMovingOrWaiting)) {
                    tracker.markBatchStarted(sessionId, batch.batchId);

                    return true;
                }

                // A stopped batch stays, also after a reload, until Done, so it can be resumed from here.
                if (files.some(isStoppedFile) && !tracker.isBatchDismissed(sessionId, batch.batchId)) {
                    tracker.markBatchStarted(sessionId, batch.batchId);

                    return true;
                }

                return tracker.batchStartedAt(sessionId, batch.batchId) != null
                    && !tracker.isBatchDismissed(sessionId, batch.batchId);
            })
            .sort((left, right) => left.createdAt - right.createdAt);
        showBatches(shown, filesOf);
        renderTotal();
    };

    const reloadSafelyAsync = (): Promise<void> => reloadAsync()
        .catch(error => context.logger.warn('xfer', 'could not load the total progress', { error }));

    // While a file moves, batch events come several times a second: the Total still follows within a second.
    const reload = createDebounce(() => {
        void reloadSafelyAsync();
    }, 300, { maxWaitMs: 1000 });

    // Done takes the batches that don't move away, stopped ones too; the next transfer starts as the small ring.
    const dismissFinished = (): void => {
        const finished = [...states.values()].filter(state => !state.isRunning);
        tracker.dismissBatches(sessionId, finished.map(state => state.batchId));
        for (const state of finished) {
            states.delete(state.batchId);
            endedAt.delete(state.batchId);
        }

        renderTotal();
        if (states.size === 0) {
            setExpanded(false);
            options.onGone?.();

            return;
        }

        ring.focus();
    };

    const confirmStopAsync = async (): Promise<void> => {
        const running = [...states.values()].filter(state => state.isRunning);
        if (running.length === 0) {
            return;
        }

        const directions = new Set(running.map(state => state.batch.direction));
        const isReceiving = running[0]?.batch.direction === 'in';
        const title: TranslationKey = isReceiving ? 'transfers.stopReceivingTitle' : 'transfers.stopSendingTitle';
        // Nothing is lost, so the question has no danger colour.
        const isConfirmed = await context.dialogs.confirmAsync({
            title: { key: directions.size > 1 ? 'transfers.total.stopAllTitle' : title },
            message: { key: 'transfers.total.stopMessage', params: { name: peerNameFor(context, sessionId) } },
            confirmLabel: { key: 'common.stop' },
            cancelLabel: { key: 'transfers.keepGoing' },
        });
        if (!isConfirmed) {
            return;
        }

        stopButton.disabled = true;
        await stopBatchesAsync(context, running);
        stopButton.disabled = false;
    };

    // Every shown batch with stopped files continues on both devices from what arrived.
    const resumeAllAsync = async (): Promise<void> => {
        resumeButton.disabled = true;
        await resumeBatchesAsync(context, [...states.values()].filter(state => state.totals().stopped > 0));
        resumeButton.disabled = false;
    };

    // A tap anywhere on it opens or closes it, the ring's own tap included; its buttons do only their action.
    card.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('.total-actions') != null) {
            return;
        }

        setExpanded(card.dataset.expanded !== 'true');
    });
    stopButton.addEventListener('click', () => {
        void confirmStopAsync();
    });
    resumeButton.addEventListener('click', () => {
        void resumeAllAsync();
    });
    doneButton.addEventListener('click', dismissFinished);

    const unsubscribers = [
        tracker.onChange(change => {
            const mine = change.records.filter(record => record.sessionId === sessionId);
            for (const state of states.values()) {
                state.updateFiles(mine);
            }

            let hasNewBatch = false;
            for (const batch of change.batches.filter(item => item.sessionId === sessionId)) {
                const state = states.get(batch.batchId);
                state?.updateProgress(batch);
                hasNewBatch ||= state == null;
            }

            renderTotal();
            if ((change.isStructural && mine.length > 0) || hasNewBatch) {
                reload.schedule();
            }
        }),
        tracker.onBatchesChange(() => reload.schedule()),
        client.on('state', () => {
            renderTotal();
            reload.schedule();
        }),
        context.onDataChanged(() => reload.schedule()),
        // The percent and the time left are numbers drawn in code; the rest follows the language by itself.
        onLanguageChange(() => renderTotal()),
    ];

    void reloadSafelyAsync();

    return {
        element,
        setHidden: isHidden => {
            isSuppressed = isHidden;
            setHidden(element, isSuppressed || states.size === 0);
        },
        reloadAsync,
        dispose: () => {
            isDisposed = true;
            reload.cancel();
            stopClock();
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }
        },
    };
}
