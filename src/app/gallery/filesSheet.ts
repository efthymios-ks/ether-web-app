import type { AppContext } from '../appContext.js';
import { displayText, h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { DisplayText } from '../localization/translationTypes.js';

// The sheets of the session's list (View & filter, a row's ⋯ and Details): a heading with a close
// button, then the content. A bottom sheet on portrait phones and a centred dialog elsewhere (_dialogs.scss);
// Escape, the backdrop and the close button dismiss it, and focus goes back to what opened it.
// The title is a translation, or a file's name as it is.

export interface FilesSheetOptions {
    readonly context: AppContext;
    readonly title: DisplayText;
    readonly children: ReadonlyArray<Node | null | undefined>;
    readonly className?: string;
    // Called once, however the sheet closes.
    readonly onClose?: () => void;
    readonly initialFocus?: HTMLElement;
}

export interface FilesSheet {
    readonly element: HTMLElement;
    close(): void;
}

export function openFilesSheet(options: FilesSheetOptions): FilesSheet {
    let isClosed = false;
    const finish = (): void => {
        if (isClosed) {
            return;
        }

        isClosed = true;
        options.onClose?.();
    };
    const closeButton = h('button', {
        class: 'icon-button files-sheet-close',
        html: ICONS.close,
        translatedAttrs: { 'aria-label': 'common.close' },
        attrs: { type: 'button' },
    });
    const content = h('div', {
        class: options.className == null ? 'files-sheet' : `files-sheet ${options.className}`,
        children: [
            h('div', {
                class: 'files-sheet-head',
                children: [h('h2', { class: 'files-sheet-title', ...displayText(options.title) }), closeButton],
            }),
            ...options.children,
        ],
    });
    const handle = options.context.dialogs.openModal({
        title: options.title,
        hideTitle: true,
        content,
        variant: 'sheet',
        onDismiss: finish,
        ...(options.initialFocus == null ? {} : { initialFocus: options.initialFocus }),
    });
    const close = (): void => {
        finish();
        handle.close();
    };
    closeButton.addEventListener('click', close);

    return { element: handle.element, close };
}
