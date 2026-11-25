import type { SessionKnown } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import type { ModalHandle } from '../dialogs.js';
import { h } from '../dom.js';
import { relativeWhen } from '../format.js';
import type { Translation } from '../localization/translationTypes.js';
import { describeClientError } from '../transfers/fileActions.js';
import { peerAvatar } from './sessionStatus.js';

// UI plan §4.6, §6: connecting to a device this one has history with asks whether to restore the session or start
// fresh. The client holds this device's transfers until the answer, and the prompt shows on both devices.
// Start fresh from either side wins: the peer's `session-reset` closes this prompt with a toast. Escape or a tap
// outside keeps the history, as Restore does. The prompt stays open when the link drops: Start fresh still clears
// this device and reaches the peer at the next connection.

export interface RestorePrompt {
    // The session whose prompt is open.
    readonly sessionId: string | undefined;
    dispose(): void;
}

interface OpenPrompt {
    readonly sessionId: string;
    readonly peerName: string;
    readonly handle: ModalHandle;
    readonly summary: HTMLElement;
}

// What the session holds, one fact per translation: when it last connected, what went each way (counts that
// are zero are left out) and how many unfinished files resume.
function countsText(info: SessionKnown): Translation | undefined {
    const received: Translation = { key: 'restore.received', params: { count: info.receivedCount } };
    const sent: Translation = { key: 'restore.sent', params: { count: info.sentCount } };
    if (info.receivedCount > 0 && info.sentCount > 0) {
        return { key: 'restore.counts', params: { received, sent } };
    }

    if (info.receivedCount > 0) {
        return received;
    }

    return info.sentCount > 0 ? sent : undefined;
}

// "Last connected Yesterday 20:07 · 13 received, 8 sent · 3 unfinished files resume", the unfinished part in bold.
export function restoreSummary(info: SessionKnown, now: number = Date.now()): Node[] {
    const counts = countsText(info);
    const when = relativeWhen(info.lastConnectedAt, now);
    const unfinished: Translation = { key: 'restore.unfinished', params: { count: info.unfinishedCount } };
    const facts: HTMLElement[] = [
        h('span', { translation: { key: 'restore.lastConnected', params: { when } } }),
        ...(counts == null ? [] : [h('span', { translation: counts })]),
        ...(info.unfinishedCount > 0 ? [h('strong', { translation: unfinished })] : []),
    ];

    return facts.flatMap((fact, index) => (index === 0 ? [fact] : [document.createTextNode(' · '), fact]));
}

export function createRestorePrompt(context: AppContext): RestorePrompt {
    const { client, dialogs, logger } = context;
    let current: OpenPrompt | undefined;

    const closeCurrent = (): void => {
        const open = current;
        current = undefined;
        open?.handle.close();
    };

    const answerAsync = async (open: OpenPrompt, choice: 'restore' | 'fresh'): Promise<void> => {
        if (current !== open) {
            return;
        }

        closeCurrent();
        logger.info('app', 'restore prompt answered', { choice });
        try {
            if (choice === 'restore') {
                await client.restoreSessionAsync(open.sessionId);

                return;
            }

            const result = await client.startFreshAsync(open.sessionId);
            dialogs.toast(result.isPeerNotified
                ? { key: 'restore.freshEverywhere' }
                : { key: 'restore.freshHereFirst', params: { name: open.peerName } }, { tone: 'ok' });
        } catch (error) {
            dialogs.toast(describeClientError(error), { tone: 'fail' });
        }
    };

    const show = (info: SessionKnown): void => {
        if (current?.sessionId === info.sessionId) {
            current.summary.replaceChildren(...restoreSummary(info));

            return;
        }

        closeCurrent();
        let open: OpenPrompt | undefined;
        const answer = (choice: 'restore' | 'fresh'): void => {
            if (open != null) {
                void answerAsync(open, choice);
            }
        };
        const summary = h('p', { class: 'dialog-message restore-summary', children: restoreSummary(info) });
        const restoreButton = h('button', {
            class: 'button button-primary',
            translation: 'restore.restore',
            dataset: { choice: 'restore' },
            attrs: { type: 'button' },
            on: { click: () => answer('restore') },
        });
        const content = h('div', {
            class: 'dialog-body restore-prompt',
            children: [
                summary,
                h('p', {
                    class: 'restore-note',
                    translation: { key: 'restore.note', params: { name: info.peerName } },
                }),
                h('div', {
                    class: 'dialog-actions',
                    dataset: { layout: 'row' },
                    children: [
                        h('button', {
                            class: 'button',
                            translation: 'restore.startFresh',
                            dataset: { choice: 'fresh' },
                            attrs: { type: 'button' },
                            on: { click: () => answer('fresh') },
                        }),
                        restoreButton,
                    ],
                }),
            ],
        });
        const handle = dialogs.openModal({
            title: { key: 'restore.title', params: { name: info.peerName } },
            icon: peerAvatar(info.peerName, client.peer?.platform),
            content,
            onDismiss: () => answer('restore'),
            initialFocus: restoreButton,
        });
        open = { sessionId: info.sessionId, peerName: info.peerName, handle, summary };
        current = open;
    };

    const unsubscribers = [
        client.on('session-known', show),
        client.on('session-reset', reset => {
            const wasOpen = current?.sessionId === reset.sessionId;
            if (wasOpen) {
                closeCurrent();
            }

            if (wasOpen || reset.removed > 0) {
                dialogs.toast({ key: 'restore.peerStartedFresh', params: { name: reset.peerName } });
            }
        }),
    ];

    return {
        get sessionId() {
            return current?.sessionId;
        },
        dispose: () => {
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }

            closeCurrent();
        },
    };
}
