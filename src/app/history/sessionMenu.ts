import type { ClearScope, ClearSummary } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import { describeClientError, peerNameFor } from '../transfers/fileErrors.js';

// §7.6: the peer bar's ⋯ (More actions): Disconnect while connected, then Clear sent…, Clear received… and
// Reset this device…, each confirmed with the client's counts. Only this session's files go; the peer stays
// paired, and the 'session-cleared' event makes the screen reload what it shows.

export interface SessionMenuOptions {
    readonly context: AppContext;
    readonly sessionId: string;
}

export interface ClearPlan {
    readonly title: Translation;
    readonly message: Translation;
    readonly confirmLabel: Translation;
    // The "Also cancel and clear…" checkbox, when there are transfers in progress to opt into.
    readonly unfinishedOption?: Translation;
    // Whether the transfers in progress go without asking: always for Reset, and when nothing else is left.
    readonly includesUnfinished: boolean;
}

const MENU_LABELS: Readonly<Record<ClearScope, TranslationKey>> = Object.freeze({
    sent: 'session.menu.clearSent',
    received: 'session.menu.clearReceived',
    all: 'session.menu.reset',
});

const SCOPES: readonly ClearScope[] = Object.freeze(['sent', 'received', 'all']);

function hasAnything(summary: ClearSummary): boolean {
    return summary.finished + summary.unfinished > 0;
}

// Whole sentences one after the other, each in its own words.
function sentences(first: Translation, ...rest: readonly Translation[]): Translation {
    const [next, ...others] = rest;

    return next == null
        ? first
        : { key: 'transfers.join.sentences', params: { first, second: sentences(next, ...others) } };
}

// "8 haven't been downloaded yet.", before what the clear keeps.
function withNotDownloaded(summary: ClearSummary, last: Translation): Translation {
    return summary.notDownloaded > 0
        ? sentences({ key: 'session.clear.notDownloaded', params: { count: summary.notDownloaded } }, last)
        : last;
}

// The confirmation for one scope, e.g. "Clear 120 received files (1.2 GB)?" "8 haven't been downloaded yet."
export function clearPlan(scope: ClearScope, summary: ClearSummary, peerName: string): ClearPlan {
    const size = { size: summary.bytes };
    if (scope === 'all') {
        const cancels: Translation = { key: 'session.clear.resetCancels', params: { count: summary.unfinished } };
        const clears: Translation = summary.unfinished > 0
            ? { key: 'session.clear.resetClearsAndCancels', params: { count: summary.finished, size, cancels } }
            : { key: 'session.clear.resetClears', params: { count: summary.finished, size } };

        return {
            title: { key: 'session.clear.resetTitle', params: { name: peerName } },
            message: sentences(clears, withNotDownloaded(summary, {
                key: 'session.clear.staysPaired',
                params: { name: peerName },
            })),
            confirmLabel: { key: 'session.clear.resetConfirm' },
            includesUnfinished: true,
        };
    }

    if (summary.finished === 0) {
        return {
            title: { key: 'session.clear.cancelTitle', params: { count: summary.unfinished } },
            message: { key: 'session.clear.cancelMessage', params: { name: peerName } },
            confirmLabel: { key: 'session.clear.confirm' },
            includesUnfinished: true,
        };
    }

    const keeps: Translation = scope === 'sent'
        ? { key: 'session.clear.peerKeeps', params: { name: peerName } }
        : { key: 'session.clear.zipsKeep' };

    return {
        title: {
            key: scope === 'sent' ? 'session.clear.sentTitle' : 'session.clear.receivedTitle',
            params: { count: summary.finished, size },
        },
        message: withNotDownloaded(summary, keeps),
        confirmLabel: { key: 'session.clear.confirm' },
        unfinishedOption: summary.unfinished > 0
            ? { key: 'session.clear.alsoCancel', params: { count: summary.unfinished } }
            : undefined,
        includesUnfinished: false,
    };
}

export function createSessionMenu(options: SessionMenuOptions): HTMLButtonElement {
    const { context, sessionId } = options;
    const button = h('button', {
        class: 'icon-button session-menu',
        html: ICONS.more,
        dataset: { action: 'session-menu' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        translatedAttrs: { 'aria-label': 'common.moreActions', 'data-tooltip': 'common.moreActions' },
    });

    const confirmAsync = async (scope: ClearScope, summary: ClearSummary): Promise<void> => {
        const plan = clearPlan(scope, summary, peerNameFor(context, sessionId));
        const checkbox = h('input', { class: 'clear-unfinished-box', attrs: { type: 'checkbox' } });
        const choice = await context.dialogs.chooseAsync({
            title: plan.title,
            message: plan.message,
            body: plan.unfinishedOption == null
                ? undefined
                : h('label', {
                    class: 'check-row clear-unfinished',
                    children: [checkbox, h('span', { translation: plan.unfinishedOption })],
                }),
            choices: [
                { id: 'cancel', label: { key: 'common.cancel' } },
                { id: 'confirm', label: plan.confirmLabel, tone: 'danger' },
            ],
        });
        if (choice !== 'confirm') {
            return;
        }

        try {
            const includeUnfinished = plan.includesUnfinished || checkbox.checked;
            const { removed } = await context.client.clearSessionFilesAsync(sessionId, { scope, includeUnfinished });
            context.logger.info('store', 'session files cleared', { scope, includeUnfinished, removed });
            context.dialogs.toast({ key: 'session.clear.cleared', params: { count: removed } }, { tone: 'ok' });
        } catch (error) {
            context.dialogs.toast(describeClientError(error), { tone: 'fail' });
        }
    };

    const disconnectAsync = async (): Promise<void> => {
        const isConfirmed = await context.dialogs.confirmAsync({
            title: { key: 'session.disconnect.title' },
            message: { key: 'session.disconnect.message' },
            confirmLabel: { key: 'common.disconnect' },
        });
        if (isConfirmed) {
            await context.client.disconnectAsync().catch(() => undefined);
        }
    };

    // A guard instead of disabling the button, so focus can come back to it when the dialogs close.
    let isOpen = false;

    const openAsync = async (): Promise<void> => {
        if (isOpen) {
            return;
        }

        isOpen = true;
        try {
            const summaries = await Promise.all(SCOPES.map(scope => context.client.getClearSummaryAsync(sessionId, scope)
                .catch(() => ({ finished: 0, unfinished: 0, notDownloaded: 0, bytes: 0 }))));
            const available = SCOPES.filter((_, index) => {
                const summary = summaries[index];

                return summary != null && hasAnything(summary);
            });
            const peerName = peerNameFor(context, sessionId);
            const isConnected = context.client.state === 'connected' && context.client.peer?.sessionId === sessionId;
            const choice = await context.dialogs.chooseAsync({
                title: peerName,
                // The title already names the device.
                message: available.length === 0 ? { key: 'session.menu.nothingToClear' } : undefined,
                choices: [
                    ...(isConnected
                        ? [{ id: 'disconnect', label: { key: 'common.disconnect' }, icon: ICONS.disconnect } as const]
                        : []),
                    ...available.map(scope => ({
                        id: scope,
                        label: { key: MENU_LABELS[scope] },
                        tone: scope === 'all' ? 'danger' as const : 'default' as const,
                        icon: ICONS.trash,
                    })),
                ],
                asMenu: true,
            });
            if (choice === 'disconnect') {
                await disconnectAsync();

                return;
            }

            const index = SCOPES.findIndex(scope => scope === choice);
            const summary = summaries[index];
            if (index >= 0 && summary != null) {
                await confirmAsync(SCOPES[index] as ClearScope, summary);
            }
        } finally {
            isOpen = false;
        }
    };

    button.addEventListener('click', () => {
        void openAsync();
    });

    return button;
}
