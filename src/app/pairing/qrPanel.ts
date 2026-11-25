import type { AppContext } from '../appContext.js';
import { copyTextAsync } from '../clipboard.js';
import { h, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey } from '../localization/translationTypes.js';
import type { CodeKind } from './codeIntake.js';

// UI-03: a big QR, black on white in every theme, framed in the accent colour for this device's code and in the
// ok colour for a reply, with Copy code right under it, which copies the bare code. The code itself is never shown
// as text: nobody types it.

export const COPIED_LABEL_MS = 2000;

export interface QrPanelOptions {
    // `${appUrl}#${code}`: what the QR holds, so the system camera can open the app with it (HS-06).
    readonly url: string;
    // What Copy copies.
    readonly code: string;
    readonly kind: CodeKind;
    // Shown beside Copy code, e.g. "Expires in 4:59 · works once".
    readonly note?: HTMLElement;
}

export const COPY_LABEL: TranslationKey = 'pairing.qr.copy';
const COPIED_LABEL: TranslationKey = 'pairing.qr.copied';
const BRIGHTNESS_HINT: TranslationKey = 'pairing.qr.brightness';

const QR_LABELS: Readonly<Record<CodeKind, TranslationKey>> = Object.freeze({
    offer: 'pairing.qr.offerLabel',
    reply: 'pairing.qr.replyLabel',
});

export function createQrPanel(context: AppContext, options: QrPanelOptions): HTMLElement {
    const copyLabel = h('span', { translation: COPY_LABEL, attrs: { 'aria-live': 'polite' } });
    const copyButton = h('button', {
        class: 'button button-quiet qr-copy',
        dataset: { action: 'copy-code', kind: options.kind },
        attrs: { type: 'button' },
        children: [h('span', { class: 'button-icon', html: ICONS.copy }), copyLabel],
    });
    let resetTimer: ReturnType<typeof setTimeout> | undefined;

    const confirm = (): void => {
        setTranslation(copyLabel, COPIED_LABEL);
        copyButton.dataset.state = 'copied';
        if (resetTimer != null) {
            clearTimeout(resetTimer);
        }

        resetTimer = setTimeout(() => {
            setTranslation(copyLabel, COPY_LABEL);
            delete copyButton.dataset.state;
        }, COPIED_LABEL_MS);
    };

    const copyAsync = async (): Promise<void> => {
        if (await copyTextAsync(options.code)) {
            confirm();

            return;
        }

        context.dialogs.toast({ key: 'pairing.qr.copyFailed' }, { tone: 'warn' });
    };

    copyButton.addEventListener('click', () => {
        void copyAsync();
    });

    return h('figure', {
        class: 'qr-figure',
        dataset: { kind: options.kind },
        children: [
            h('div', {
                class: 'qr-code',
                html: context.services.renderQrSvg(options.url),
                attrs: { role: 'img' },
                translatedAttrs: { 'aria-label': QR_LABELS[options.kind] },
            }),
            h('figcaption', {
                class: 'qr-caption',
                children: [
                    h('span', { class: 'qr-copy-row', children: [copyButton, options.note ?? null] }),
                    h('span', { class: 'qr-hint', translation: BRIGHTNESS_HINT }),
                ],
            }),
        ],
    });
}
