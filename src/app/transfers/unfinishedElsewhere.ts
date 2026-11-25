import type { UnfinishedElsewhere } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { h } from '../dom.js';
import { t } from '../localization/translations.js';
import type { Translation } from '../localization/translationTypes.js';
import { describeClientError } from './fileErrors.js';

// Unfinished files of other paired devices can be sent to the one connected now, e.g. after a phone was replaced.
// One card per connection: Send to <peer>, or Not now until the next connection.

export interface UnfinishedElsewhereCardOptions {
    readonly context: AppContext;
    readonly sessionId: string;
}

export interface UnfinishedElsewhereCard {
    readonly element: HTMLElement;
    dispose(): void;
}

// "3 unfinished files from iPhone (12.0 MB). Send them to Pixel 8?", or "… from 2 other devices …".
export function unfinishedElsewhereText(groups: readonly UnfinishedElsewhere[], peerName: string): Translation {
    const count = groups.reduce((total, group) => total + group.fileCount, 0);
    const size = { size: groups.reduce((total, group) => total + group.totalBytes, 0) };
    const [only] = groups;

    return groups.length === 1 && only != null
        ? { key: 'transfers.elsewhere.fromDevice', params: { count, source: only.peerName, size, name: peerName } }
        : { key: 'transfers.elsewhere.fromDevices', params: { count, devices: groups.length, size, name: peerName } };
}

// "2 sent, 1 to pick again".
export function sentSummaryText(result: { readonly queued: number; readonly needsFile: number }): Translation {
    const sent: Translation = { key: 'transfers.elsewhere.sent', params: { count: result.queued } };

    return result.needsFile > 0
        ? {
            key: 'transfers.elsewhere.summary',
            params: { sent, pick: { key: 'transfers.elsewhere.toPick', params: { count: result.needsFile } } },
        }
        : sent;
}

export function createUnfinishedElsewhereCard(options: UnfinishedElsewhereCardOptions): UnfinishedElsewhereCard {
    const { context, sessionId } = options;
    const { client } = context;
    const element = h('div', { class: 'unfinished-elsewhere', attrs: { hidden: true } });
    const dismissedConnections = new Set<string>();
    let groups: UnfinishedElsewhere[] = [];
    let isSending = false;

    const connectionId = (): string | undefined => (client.state === 'connected' && client.peer?.sessionId === sessionId
        ? client.peer.connectionId
        : undefined);

    const sendAsync = async (button: HTMLButtonElement): Promise<void> => {
        if (isSending) {
            return;
        }

        isSending = true;
        button.disabled = true;
        try {
            const result = await client.sendUnfinishedHereAsync(groups.map(group => group.sessionId));
            context.dialogs.toast(sentSummaryText(result), { tone: 'ok' });
            groups = [];
            context.notifyDataChanged();
        } catch (error) {
            context.dialogs.toast(describeClientError(error), { tone: 'fail' });
        } finally {
            isSending = false;
            render();
        }
    };

    const render = (): void => {
        const current = connectionId();
        const peerName = client.peer?.displayName ?? t('transfers.otherDevice');
        const visible = groups.filter(group => group.sessionId !== sessionId && group.fileCount > 0);
        if (current == null || dismissedConnections.has(current) || visible.length === 0) {
            element.replaceChildren();
            element.hidden = true;

            return;
        }

        const ready = visible.reduce((total, group) => total + group.readyCount, 0);
        const files = visible.reduce((total, group) => total + group.fileCount, 0);
        const sendButton = h('button', {
            class: 'button button-primary',
            translation: { key: 'transfers.elsewhere.sendTo', params: { name: peerName } },
            attrs: { type: 'button' },
            dataset: { action: 'send-unfinished' },
        });
        sendButton.addEventListener('click', () => {
            void sendAsync(sendButton);
        });
        element.replaceChildren(h('section', {
            class: 'prompt-card card',
            dataset: { tone: 'info' },
            translatedAttrs: { 'aria-label': 'transfers.elsewhere.label' },
            children: [
                h('p', { class: 'prompt-text', translation: unfinishedElsewhereText(visible, peerName) }),
                visible.length > 1
                    ? h('ul', {
                        class: 'unfinished-elsewhere-list',
                        children: visible.map(group => h('li', {
                            translation: {
                                key: 'transfers.elsewhere.row',
                                params: {
                                    name: group.peerName,
                                    count: group.fileCount,
                                    size: { size: group.totalBytes },
                                },
                            },
                        })),
                    })
                    : null,
                ready < files
                    ? h('p', {
                        class: 'prompt-note',
                        translation: { key: 'transfers.elsewhere.pickFirst', params: { count: files - ready } },
                    })
                    : null,
                h('div', {
                    class: 'prompt-actions',
                    children: [
                        h('button', {
                            class: 'button',
                            translation: 'transfers.elsewhere.notNow',
                            attrs: { type: 'button' },
                            dataset: { action: 'dismiss-unfinished' },
                            on: {
                                click: () => {
                                    dismissedConnections.add(current);
                                    render();
                                },
                            },
                        }),
                        sendButton,
                    ],
                }),
            ],
        }));
        element.hidden = false;
    };

    const loadAsync = async (): Promise<void> => {
        if (connectionId() == null) {
            render();

            return;
        }

        try {
            groups = await client.listUnfinishedElsewhereAsync();
        } catch (error) {
            context.logger.warn('resume', 'could not list unfinished files of other devices', { error });
        }

        render();
    };

    const unsubscribers = [
        client.on('unfinished-elsewhere', next => {
            groups = [...next];
            render();
        }),
        client.on('state', state => {
            if (state === 'connected') {
                void loadAsync();

                return;
            }

            render();
        }),
    ];

    void loadAsync();

    return {
        element,
        dispose: () => {
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }
        },
    };
}
