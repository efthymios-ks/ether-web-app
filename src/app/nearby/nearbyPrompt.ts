import type { PairRequest } from '../../discovery/discoveryTypes.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h } from '../dom.js';
import type { TranslationKey } from '../localization/translationTypes.js';
import { devicePlatformLabel, deviceTypeIcon } from './deviceTypes.js';

// A nearby device asks to pair. Nothing pairs without Accept: Decline, Escape and the backdrop all say no.

export const NEARBY_PROMPT_TEXT: TranslationKey = 'nearby.prompt.text';

export interface NearbyPromptOptions {
    readonly request: PairRequest;
    // A session with a peer of this name exists, so the request reads as connecting again.
    readonly isPairedBefore: boolean;
    readonly onAccept: () => void;
    readonly onDecline: () => void;
}

export function openNearbyPrompt(dialogs: Dialogs, options: NearbyPromptOptions): ModalHandle {
    const { from } = options.request;
    let handle: ModalHandle | undefined;

    const choose = (callback: () => void): void => {
        handle?.close();
        callback();
    };

    const platform = devicePlatformLabel(from);
    const declineButton = h('button', {
        class: 'button',
        translation: 'common.decline',
        dataset: { action: 'decline-nearby' },
        attrs: { type: 'button' },
        on: { click: () => choose(options.onDecline) },
    });
    const acceptButton = h('button', {
        class: 'button button-primary',
        translation: 'common.accept',
        dataset: { action: 'accept-nearby' },
        attrs: { type: 'button' },
        on: { click: () => choose(options.onAccept) },
    });
    const device = h('p', {
        class: 'nearby-prompt-device',
        children: [
            h('span', { translation: { key: 'nearby.prompt.platformNearby', params: { platform } } }),
            options.isPairedBefore
                ? h('span', { class: 'badge', dataset: { tone: 'ok' }, translation: 'nearby.tags.pairedBefore' })
                : null,
        ],
    });
    const actions = h('div', {
        class: 'dialog-actions',
        dataset: { layout: 'row' },
        children: [declineButton, acceptButton],
    });
    const content = h('div', {
        class: 'dialog-body nearby-prompt',
        children: [device, h('p', { class: 'dialog-message', translation: NEARBY_PROMPT_TEXT }), actions],
    });

    handle = dialogs.openModal({
        title: {
            key: options.isPairedBefore ? 'nearby.prompt.titleAgain' : 'nearby.prompt.title',
            params: { name: from.name },
        },
        icon: deviceTypeIcon(from.deviceType),
        content,
        onDismiss: options.onDecline,
        initialFocus: acceptButton,
    });
    handle.element.dataset.prompt = 'nearby';

    return handle;
}
