import type { Logger } from '../../core/logger.js';
import type { Dialogs, ModalHandle } from '../dialogs.js';
import { h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import { fetchLicensesAsync, LICENSES_TEXT_URL } from './licenses.js';
import type { LicenseEntry } from './licenses.js';

// The Open-source licenses sheet, opened from the line under the version in Settings: every third-party package
// the site ships, by name and version with its licence, and its full licence text when its row is opened.
// One row is open at a time. The list comes from the build (licenses.json), so it is what really ships.

export const LICENSES_TITLE: TranslationKey = 'settings.licenses.title';
export const LICENSES_FAILED_TEXT: TranslationKey = 'settings.licenses.failed';

export interface LicensesSheetOptions {
    readonly dialogs: Dialogs;
    readonly logger: Logger;
    // Test seam; reads licenses.json by default.
    readonly loadAsync?: () => Promise<readonly LicenseEntry[]>;
}

// "Ether ships with these 10 open-source packages. Each one keeps its original license."
export function licensesIntro(count: number): Translation {
    return { key: 'settings.licenses.intro', params: { count } };
}

function createEntry(entry: LicenseEntry): HTMLElement {
    return h('li', {
        class: 'licenses-item',
        children: [
            h('details', {
                // Rows that share a name close one another.
                attrs: { name: 'license' },
                children: [
                    h('summary', {
                        class: 'licenses-summary',
                        children: [
                            h('span', { class: 'licenses-name', text: entry.name }),
                            h('span', { class: 'licenses-version', text: entry.version }),
                            h('span', { class: 'badge licenses-license', text: entry.license }),
                        ],
                    }),
                    h('pre', { class: 'licenses-text', text: entry.text, attrs: { tabindex: 0 } }),
                ],
            }),
        ],
    });
}

export function openLicensesSheet(options: LicensesSheetOptions): ModalHandle {
    const { dialogs, logger } = options;
    let isClosed = false;
    const body = h('div', {
        class: 'licenses-body',
        children: [h('span', {
            class: 'spinner',
            attrs: { role: 'status' },
            translatedAttrs: { 'aria-label': 'common.loading' },
        })],
    });
    const closeButton = h('button', {
        class: 'icon-button sheet-close',
        html: ICONS.close,
        dataset: { action: 'close' },
        attrs: { type: 'button' },
        translatedAttrs: { 'aria-label': 'common.close', 'data-tooltip': 'common.close' },
    });
    const content = document.createDocumentFragment();
    content.append(closeButton, body);
    const handle = dialogs.openModal({
        title: { key: LICENSES_TITLE },
        content,
        variant: 'sheet',
        onDismiss: () => {
            isClosed = true;
        },
        initialFocus: closeButton,
    });
    handle.element.dataset.sheet = 'licenses';
    closeButton.addEventListener('click', () => {
        isClosed = true;
        handle.close();
    });

    const showAsync = async (): Promise<void> => {
        try {
            const entries = await (options.loadAsync ?? fetchLicensesAsync)();
            if (isClosed) {
                return;
            }

            body.replaceChildren(
                h('p', { class: 'licenses-intro', translation: licensesIntro(entries.length) }),
                h('ul', { class: 'licenses-list', children: entries.map(createEntry) }),
            );
        } catch (error) {
            logger.warn('app', 'the licenses could not be loaded', error);
            if (isClosed) {
                return;
            }

            body.replaceChildren(
                h('p', { class: 'licenses-intro', attrs: { role: 'alert' }, translation: LICENSES_FAILED_TEXT }),
                h('a', {
                    class: 'licenses-fallback',
                    translation: 'settings.licenses.asText',
                    attrs: { href: LICENSES_TEXT_URL, target: '_blank', rel: 'noopener' },
                }),
            );
        }
    };

    void showAsync();

    return handle;
}
