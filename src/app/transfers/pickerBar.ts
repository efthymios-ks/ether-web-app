import type { PickerKind } from '../../platform/platform.js';
import type { AppContext } from '../appContext.js';
import { h } from '../dom.js';
import { peerNameFor } from './fileErrors.js';
import { createPickerButtons } from './pickers.js';

// §5: the platform's pickers as one row of thin buttons, icon and label on one line, above the session's list and
// always shown. Each opens its picker straight from its own tap, as Safari on iPhone opens a file picker only from
// one. While this session's device isn't connected they are greyed out, and a tap says to connect first; files
// picked again for a waiting file go through a row's ⋯ (PK-05).

export interface PickerBarOptions {
    readonly context: AppContext;
    readonly sessionId: string;
}

export interface PickerBar {
    readonly element: HTMLElement;
    focus(): void;
    dispose(): void;
}

export function createPickerBar(options: PickerBarOptions): PickerBar {
    const { context, sessionId } = options;
    const { client } = context;

    const isConnectedHere = (): boolean => client.state === 'connected' && client.peer?.sessionId === sessionId;

    const pick = (kind: PickerKind): void => {
        if (isConnectedHere()) {
            context.pickFiles(kind);

            return;
        }

        const name = peerNameFor(context, sessionId);
        context.dialogs.toast({ key: 'transfers.pickers.connectFirst', params: { name } }, { tone: 'warn' });
    };

    const buttons = createPickerButtons(context.platform, pick);
    const element = h('div', {
        class: 'picker-buttons',
        attrs: { role: 'group' },
        translatedAttrs: { 'aria-label': 'transfers.pickers.group' },
        children: buttons,
    });

    const render = (): void => {
        const disabled = String(!isConnectedHere());
        for (const button of buttons) {
            if (button.getAttribute('aria-disabled') !== disabled) {
                button.setAttribute('aria-disabled', disabled);
            }
        }
    };

    const unsubscribers = [client.on('state', render), client.on('peer', render)];
    render();

    return {
        element,
        focus: () => buttons[0]?.focus(),
        dispose: () => {
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }
        },
    };
}
