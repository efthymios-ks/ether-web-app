import type { AppContext } from '../appContext.js';
import { h, setText, setTranslatedAttribute, setTranslation } from '../dom.js';
import { peerAvatar } from '../history/sessionStatus.js';
import { ICONS } from '../icons.js';
import type { TranslationKey } from '../localization/translationTypes.js';
import { createNearbySection } from '../nearby/nearbySection.js';
import type { PairingFlow } from '../pairing/pairingFlow.js';
import { openPinSheet } from '../settings/pinSheet.js';
import { openRenameSheet } from '../settings/renameSheet.js';
import { createVisibilityLine } from './visibilityLine.js';

// Home (§4.2): "You are Swift Perseus | PIN none", centred, where a tap on the name renames this device and a tap
// on the PIN sets it (R10); under it, only while this device is not visible to everyone, a quiet line that says so
// and opens the choice (SP-13); then the nearby devices and "Can't see it? Pair with a code". While connected, the
// Connected card that opens the session takes their place, and nearby search is paused. On wide screens and
// landscape phones this is the sidebar beside the pane (§4.9). It lives as long as the app, and every part of it
// changes in place.

export interface HomePanelOptions {
    readonly context: AppContext;
    readonly flow: PairingFlow;
    // True while the panel is on screen: Home, or the sidebar beside pairing by code.
    readonly isShown: () => boolean;
}

export interface HomePanel {
    readonly element: HTMLElement;
    // Holds the Home screen's paste message while Home is open.
    readonly messageSlot: HTMLElement;
    // PK-08: holds the card of files shared into the app, under the identity.
    readonly sharedSlot: HTMLElement;
    readonly isShown: boolean;
    // Moves focus to the panel's heading, e.g. on arriving at Home.
    focus(): void;
    dispose(): void;
}

export const PAUSED_KEY: TranslationKey = 'home.connected.paused';
const PIN_DOTS = '••••';

function setHidden(element: HTMLElement, isHidden: boolean): void {
    if (element.hidden !== isHidden) {
        element.hidden = isHidden;
    }
}

export function createHomePanel(options: HomePanelOptions): HomePanel {
    const { context, flow } = options;
    const { client, dialogs, logger, tracker } = context;
    const heading = h('h1', {
        class: 'home-heading',
        translation: 'home.heading',
        attrs: { id: 'home-title', tabindex: '-1' },
    });

    const nameValue = h('strong', { class: 'me-value' });
    const pinValue = h('strong', { class: 'me-value' });
    const nameButton = h('button', {
        class: 'me-button',
        dataset: { action: 'rename' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        children: [h('span', { class: 'me-label', translation: 'home.identity.youAre' }), nameValue],
        on: { click: () => openRenameSheet({ client, dialogs, logger }) },
    });
    const pinButton = h('button', {
        class: 'me-button',
        dataset: { action: 'set-pin' },
        attrs: { 'type': 'button', 'aria-haspopup': 'dialog' },
        children: [h('span', { class: 'me-label', translation: 'home.identity.pin' }), pinValue],
        on: { click: () => openPinSheet({ client, dialogs, logger }) },
    });
    const identity = h('section', {
        class: 'me',
        translatedAttrs: { 'aria-label': 'home.identity.region' },
        children: [
            nameButton,
            h('span', { class: 'me-separator', attrs: { 'aria-hidden': 'true' } }),
            pinButton,
        ],
    });

    const avatarSlot = h('span', { class: 'connected-avatar' });
    const peerName = h('span', { class: 'device-name' });
    const linkTag = h('span', { class: 'badge' });
    const movingTag = h('span', {
        class: 'badge',
        translation: 'home.connected.transferring',
        dataset: { tone: 'info' },
        attrs: { hidden: true },
    });
    // The tags describe the card for screen readers, after its name says what a tap does.
    const tags = h('span', {
        class: 'device-tags',
        attrs: { id: 'home-connected-tags' },
        children: [linkTag, movingTag],
    });
    const connectedCard = h('button', {
        class: 'device-card connected-card',
        dataset: { action: 'open-session' },
        attrs: { 'type': 'button', 'aria-describedby': 'home-connected-tags' },
        children: [
            avatarSlot,
            h('span', { class: 'device-text', children: [peerName, tags] }),
            h('span', { class: 'device-chevron', html: ICONS.chevronRight, attrs: { 'aria-hidden': 'true' } }),
        ],
        on: {
            click: () => {
                const sessionId = client.peer?.sessionId;
                if (sessionId != null) {
                    context.navigate({ name: 'session', sessionId });
                }
            },
        },
    });
    const pausedNote = h('p', { class: 'home-paused', translation: PAUSED_KEY });
    const connected = h('section', {
        class: 'home-connected',
        attrs: { 'aria-labelledby': 'home-connected-title', 'hidden': true },
        children: [
            h('h2', {
                class: 'section-title',
                translation: 'home.connected.title',
                attrs: { id: 'home-connected-title' },
            }),
            connectedCard,
            pausedNote,
        ],
    });

    const nearby = createNearbySection(context, { isShown: options.isShown });
    const messageSlot = h('div', { class: 'home-message' });
    const sharedSlot = h('div', { class: 'home-shared' });
    const pairLink = h('button', {
        class: 'link-button',
        dataset: { action: 'pair-with-code' },
        attrs: { type: 'button' },
        children: [
            h('span', { class: 'button-icon', html: ICONS.qr, attrs: { 'aria-hidden': 'true' } }),
            h('span', { translation: 'home.pairWithCode' }),
        ],
        on: { click: () => flow.openMenu() },
    });
    const footer = h('div', { class: 'home-foot', children: [pairLink] });
    const element = h('div', {
        class: 'home-panel',
        attrs: { 'role': 'region', 'aria-labelledby': 'home-title' },
        children: [heading, identity, sharedSlot, connected, nearby.element, messageSlot, footer],
    });
    const visibilityLine = createVisibilityLine({
        client,
        dialogs,
        logger,
        focusFallback: () => heading.focus({ preventScroll: true }),
    });
    identity.after(visibilityLine.element);
    // The avatar is drawn again only when the peer's name or platform changes.
    let avatarKey = '';

    const renderIdentity = (): void => {
        const { deviceName, pin } = client.settings;
        setText(nameValue, deviceName);
        const nameLabel = { key: 'home.identity.nameButton', params: { name: deviceName } } as const;
        setTranslatedAttribute(nameButton, 'aria-label', nameLabel);
        if (pin == null) {
            setTranslation(pinValue, 'home.identity.noPin');
        } else {
            setText(pinValue, PIN_DOTS);
        }

        const pinLabel = pin == null ? 'home.identity.pinButtonNone' : 'home.identity.pinButtonSet';
        setTranslatedAttribute(pinButton, 'aria-label', pinLabel);
    };

    const renderConnection = (): void => {
        const peer = client.peer;
        const isLinked = peer != null && (client.state === 'connected' || client.state === 'lost');
        const isConnected = isLinked && client.state === 'connected';
        setHidden(connected, !isLinked);
        // The link dropped: nearby devices show again below, so a device can be asked again.
        setHidden(nearby.element, isConnected);
        setHidden(footer, isConnected);
        setHidden(pausedNote, !isConnected);
        if (element.dataset.connected !== String(isConnected)) {
            element.dataset.connected = String(isConnected);
        }

        if (peer == null || !isLinked) {
            return;
        }

        const key = `${peer.displayName}:${peer.platform ?? ''}`;
        if (avatarKey !== key) {
            avatarKey = key;
            avatarSlot.replaceChildren(peerAvatar(peer.displayName, peer.platform));
        }

        setText(peerName, peer.displayName);
        if (peerName.title !== peer.displayName) {
            peerName.title = peer.displayName;
        }

        const cardLabel = { key: 'home.connected.open', params: { name: peer.displayName } } as const;
        setTranslatedAttribute(connectedCard, 'aria-label', cardLabel);
        setTranslation(linkTag, isConnected ? 'home.connected.connected' : 'home.connected.lost');
        if (linkTag.dataset.tone !== (isConnected ? 'ok' : 'fail')) {
            linkTag.dataset.tone = isConnected ? 'ok' : 'fail';
        }

        setHidden(movingTag, !(isConnected && tracker.isTransferring));
    };

    const unsubscribers = [
        client.on('settings', renderIdentity),
        client.on('state', renderConnection),
        client.on('peer', renderConnection),
        tracker.onChange(() => setHidden(movingTag, !(client.state === 'connected' && tracker.isTransferring))),
    ];
    renderIdentity();
    renderConnection();

    return {
        element,
        messageSlot,
        sharedSlot,
        get isShown() {
            return options.isShown();
        },
        focus: () => heading.focus({ preventScroll: true }),
        dispose: () => {
            for (const unsubscribe of unsubscribers) {
                unsubscribe();
            }

            nearby.dispose();
            visibilityLine.dispose();
        },
    };
}
