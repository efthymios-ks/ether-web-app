import type { Client } from '../../client/clientTypes.js';
import type { Logger } from '../../core/logger.js';
import type { Dialogs } from '../dialogs.js';
import { h, setTranslation } from '../dom.js';
import {
    openVisibilitySheet,
    readVisibility,
    visibilityLineText,
    watchVisibility,
} from '../settings/visibilitySheet.js';

// Home's line under the identity (SP-13): "Visible to paired devices only", "Visible to no one" or
// "Visible to everyone for 9 min". It shows only while this device is not simply visible to everyone and nearby
// devices are on, since the normal state needs no words. A tap opens the same choice as the Settings row.

export interface VisibilityLineOptions {
    readonly client: Client;
    readonly dialogs: Dialogs;
    readonly logger: Logger;
    // Takes the focus when a choice made the line go away.
    readonly focusFallback: () => void;
}

export interface VisibilityLine {
    readonly element: HTMLElement;
    dispose(): void;
}

export function createVisibilityLine(options: VisibilityLineOptions): VisibilityLine {
    const { client, dialogs, logger } = options;
    const button = h('button', {
        class: 'me-visibility-button',
        dataset: { action: 'change-visibility' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        on: {
            click: () => openVisibilitySheet({
                client,
                dialogs,
                logger,
                onClosed: () => {
                    if (element.hidden) {
                        options.focusFallback();
                    }
                },
            }),
        },
    });
    const element = h('p', { class: 'me-visibility', attrs: { hidden: true }, children: [button] });

    const render = (): void => {
        const text = client.settings.findNearbyDevices
            ? visibilityLineText(readVisibility(client.settings, Date.now()))
            : undefined;
        if (text != null) {
            setTranslation(button, text);
        }

        if (element.hidden !== (text == null)) {
            element.hidden = text == null;
        }
    };

    const stopWatching = watchVisibility(client, render);
    render();

    return { element, dispose: stopWatching };
}
