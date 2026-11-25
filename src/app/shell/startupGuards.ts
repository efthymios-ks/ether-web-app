import type { ShareOutcome } from '../../core/shareInbox.js';
import { isStorageSupported } from '../../storage/storageSupport.js';
import { displayText, h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';

// §2: one clear screen when the browser lacks what Ether needs; §7.5: one tab holds the connection.
// These screens show before the app starts, in the language startTranslations picked.

export const CONNECTION_LOCK = 'ether-connection';

export interface SupportCheck {
    readonly isSupported: boolean;
    // What is missing, as keys of the translation files.
    readonly missing: readonly TranslationKey[];
}

interface RequiredFeature {
    readonly label: TranslationKey;
    isPresent(scope: typeof globalThis): boolean;
}

const REQUIRED_FEATURES: readonly RequiredFeature[] = [
    { label: 'shell.startup.featureWebRtc', isPresent: scope => typeof scope.RTCPeerConnection === 'function' },
    { label: 'shell.startup.featureStorage', isPresent: isStorageSupported },
];

export function checkSupport(scope: typeof globalThis = globalThis): SupportCheck {
    const missing = REQUIRED_FEATURES
        .filter(feature => !feature.isPresent(scope))
        .map(feature => feature.label);

    return { isSupported: missing.length === 0, missing };
}

export type LockStatus = 'acquired' | 'taken' | 'unsupported';

export interface ConnectionLock {
    readonly status: LockStatus;
    release(): void;
}

interface LockManagerLike {
    request(name: string, options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void>): Promise<unknown>;
}

// Without Web Locks the app carries on; two tabs may then both pair.
export function acquireConnectionLockAsync(locks?: LockManagerLike): Promise<ConnectionLock> {
    const manager = locks ?? (navigator as Navigator & { locks?: LockManagerLike }).locks;
    if (manager?.request == null) {
        return Promise.resolve({ status: 'unsupported', release: () => undefined });
    }

    return new Promise(resolve => {
        let release: () => void = () => undefined;
        const held = new Promise<void>(done => {
            release = done;
        });

        manager.request(CONNECTION_LOCK, { ifAvailable: true }, async lock => {
            if (lock == null) {
                resolve({ status: 'taken', release: () => undefined });

                return;
            }

            resolve({ status: 'acquired', release });
            await held;
        }).catch(() => resolve({ status: 'unsupported', release: () => undefined }));
    });
}

function startupCard(title: Translation, children: ReadonlyArray<Node | null>): HTMLElement {
    return h('section', {
        class: 'startup-screen',
        attrs: { 'aria-labelledby': 'startup-title' },
        children: [
            h('div', {
                class: 'startup-card',
                children: [
                    h('span', { class: 'startup-brand', html: ICONS.brand }),
                    h('h1', {
                        class: 'startup-title',
                        translation: title,
                        attrs: { id: 'startup-title', tabindex: '-1' },
                    }),
                    ...children,
                ],
            }),
        ],
    });
}

export function renderNotSupported(container: HTMLElement, check: SupportCheck, note?: DisplayText): void {
    container.replaceChildren(startupCard({ key: 'shell.startup.notSupportedTitle' }, [
        h('p', { translation: 'shell.startup.notSupportedIntro' }),
        h('ul', { class: 'startup-list', children: check.missing.map(item => h('li', { translation: item })) }),
        h('p', { translation: 'shell.startup.notSupportedAdvice' }),
        note == null ? null : h('p', { class: 'startup-note', ...displayText(note) }),
    ]));
}

export interface OtherTabOptions {
    // undefined: no code came with this page; true: the other tab took it; false: no tab answered (HS-07).
    readonly forwarded?: boolean;
    // PK-07: how the share that opened this window ended.
    readonly share?: ShareOutcome;
    readonly onRetry: () => void;
}

// Shared with the dialogs that say the same once the app runs.
export const PAIRING_CONTINUED_TITLE: Translation = Object.freeze({ key: 'shell.startup.pairingContinuedTitle' });
export const PAIRING_CONTINUED_TEXT: Translation = Object.freeze({ key: 'shell.startup.pairingContinuedText' });

export const SHARED_ELSEWHERE_TITLE: Translation = Object.freeze({ key: 'shell.startup.sharedElsewhereTitle' });
export const SHARED_ELSEWHERE_TEXT: Translation = Object.freeze({ key: 'shell.startup.sharedElsewhereText' });
export const SHARE_FAILED_TITLE: Translation = Object.freeze({ key: 'shell.startup.shareFailedTitle' });
export const SHARE_FAILED_TEXT: Translation = Object.freeze({ key: 'shell.startup.shareFailedText' });

export function renderOtherTab(container: HTMLElement, options: OtherTabOptions): void {
    // HS-07: a reply link opened in a new tab went to the tab holding the offer, and this tab only says so.
    if (options.forwarded === true) {
        const text = h('p', { translation: PAIRING_CONTINUED_TEXT });
        container.replaceChildren(startupCard(PAIRING_CONTINUED_TITLE, [text]));

        return;
    }

    // PK-07: a share opened this window beside one that holds the connection. The files are in the inbox both
    // windows read, and Try again takes over here once the other window is closed.
    const shareTexts = options.share === 'received'
        ? { title: SHARED_ELSEWHERE_TITLE, text: SHARED_ELSEWHERE_TEXT }
        : options.share === 'failed' ? { title: SHARE_FAILED_TITLE, text: SHARE_FAILED_TEXT } : undefined;
    if (shareTexts != null) {
        container.replaceChildren(startupCard(shareTexts.title, [
            h('p', { translation: shareTexts.text }),
            h('button', {
                class: 'button',
                translation: 'common.tryAgain',
                attrs: { type: 'button' },
                on: { click: () => options.onRetry() },
            }),
        ]));

        return;
    }

    const isNotTaken = options.forwarded === false;

    container.replaceChildren(startupCard({ key: 'shell.startup.otherTabTitle' }, [
        h('p', { translation: 'shell.startup.otherTabText' }),
        isNotTaken ? h('p', { class: 'startup-note', translation: 'shell.startup.otherTabNotTaken' }) : null,
        h('button', {
            class: 'button button-primary',
            translation: 'common.tryAgain',
            attrs: { type: 'button' },
            on: { click: () => options.onRetry() },
        }),
    ]));
}

// The page couldn't start, e.g. storage is blocked in a private window.
export function renderStartupError(container: HTMLElement, error: unknown, onRetry: () => void): void {
    const detail = error instanceof Error ? error.message : String(error);
    container.replaceChildren(startupCard({ key: 'shell.startup.startErrorTitle' }, [
        h('p', { translation: 'shell.startup.startErrorText' }),
        // The detail comes from the browser or a library, so it stays as it is.
        h('p', { class: 'startup-note', text: detail }),
        h('button', {
            class: 'button button-primary',
            translation: 'common.reload',
            attrs: { type: 'button' },
            on: { click: () => onRetry() },
        }),
    ]));
}
