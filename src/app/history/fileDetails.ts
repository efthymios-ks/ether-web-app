import type { FileRecord } from '../../client/clientTypes.js';
import { documentKindOf } from '../../media/documentKind.js';
import { isPreviewCategory } from '../../media/fileCategory.js';
import type { AppContext } from '../appContext.js';
import { displayText, h } from '../dom.js';
import { categoryOf, createFileIcon, createThumbImage } from '../fileIcon.js';
import { formatClock, formatCoordinates, formatDateTime, formatTakenAt } from '../format.js';
import {
    canShowMedia,
    isReadableHere,
    mayOpenInViewer,
    readFileAsync,
    typedForPreview,
} from '../gallery/fileOpening.js';
import { openFilesSheet } from '../gallery/filesSheet.js';
import { canDownloadZip } from '../gallery/rowMenu.js';
import { ICONS } from '../icons.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';
import { createMapsLink } from '../mapsLink.js';
import type { FileActions } from '../transfers/fileActions.js';
import { isVerifyFailed, peerNameFor, reportDamaged } from '../transfers/fileErrors.js';
import { fileRef } from '../transfers/fileRef.js';
import { rowActionsFor } from '../transfers/fileRow.js';
import { listStatus } from '../transfers/fileStatus.js';

export interface FileDetailsOptions {
    readonly context: AppContext;
    readonly actions: FileActions;
    readonly record: FileRecord;
    // The preview's tap: the full-size viewer at this file (GL-06). Without it the preview is a picture only.
    readonly onView?: () => void;
    // After Delete took the file out of the app.
    readonly onChanged?: () => void;
}

const CANNOT_PLAY_TEXT: Translation = Object.freeze({ key: 'details.cannotPlay' });
const CANNOT_OPEN_TEXT: Translation = Object.freeze({ key: 'details.cannotOpen' });

// A term and its value: a node, a value that is not translated (a date, a name), or a translation.
function detailRow(term: TranslationKey, value: Node | string | Translation): HTMLElement[] {
    const shown = typeof value === 'string' || value instanceof Node ? value : h('span', { translation: value });

    return [h('dt', { translation: term }), h('dd', { children: [shown] })];
}

// The camera's make and model, with the lens after a dot.
function cameraOf(metadata: FileRecord['metadata']): string | undefined {
    const camera = [metadata?.make, metadata?.model].filter(part => part != null && part.length > 0).join(' ');
    if (camera.length === 0) {
        return undefined;
    }

    return metadata?.lens == null ? camera : `${camera} · ${metadata.lens}`;
}

// Size, dates, location with Open in Maps (opened only on a tap), camera, length, tags, folder, type, status
// and, for a damaged stored copy, a warning.
function describe(context: AppContext, record: FileRecord): HTMLElement[] {
    const peer = peerNameFor(context, record.sessionId);
    const metadata = record.metadata;
    const rows: HTMLElement[] = [];
    // The size twice, "2.1 GB (2,147,483,648 bytes)", then a picture's pixels; the pixels keep their digits whole.
    const size = { size: { size: record.size }, count: record.size };
    rows.push(...detailRow('details.terms.size', metadata?.width != null && metadata.height != null
        ? {
            key: 'details.sizeWithDimensions',
            params: { ...size, width: String(metadata.width), height: String(metadata.height) },
        }
        : { key: 'details.size', params: size }));
    if (record.completedAt != null) {
        const term = record.direction === 'in' ? 'details.terms.received' : 'details.terms.sent';
        rows.push(...detailRow(term, formatDateTime(record.completedAt)));
    }

    if (metadata?.takenAt != null) {
        const taken = formatTakenAt(metadata.takenAt);
        rows.push(...detailRow('details.terms.dateTaken', metadata.takenAtSource === 'file'
            ? { key: 'details.takenFromFile', params: { taken } }
            : taken));
    }

    if (metadata?.latitude != null && metadata.longitude != null) {
        rows.push(...detailRow('details.terms.location', h('span', {
            children: [
                `${formatCoordinates(metadata.latitude, metadata.longitude)} · `,
                createMapsLink(metadata.latitude, metadata.longitude, 'files-map-link'),
            ],
        })));
    }

    const camera = cameraOf(metadata);
    if (camera != null) {
        rows.push(...detailRow('details.terms.camera', camera));
    }

    if (metadata?.durationSeconds != null) {
        rows.push(...detailRow('details.terms.length', formatClock(metadata.durationSeconds)));
    }

    if (metadata?.tags != null && metadata.tags.length > 0) {
        rows.push(...detailRow('details.terms.tags', metadata.tags.join(', ')));
    }

    if (record.relativePath != null) {
        rows.push(...detailRow('details.terms.folder', record.relativePath));
    }

    if (record.mime.length > 0) {
        rows.push(...detailRow('details.terms.type', record.mime));
    }

    // A damaged stored copy says so under its status, which reads Damaged.
    const status = listStatus(record, peer);
    const statusText = h('span', {
        class: 'files-details-status',
        ...displayText(status.translation),
        dataset: { tone: status.tone },
    });
    const damaged = record.note === 'damaged'
        ? [h('span', {
            class: 'files-details-damaged',
            translation: { key: 'details.damaged', params: { name: peer } },
        })]
        : [];
    rows.push(...detailRow('details.terms.status', h('span', { children: [statusText, ...damaged] })));

    return rows;
}

// MD-07: the Details sheet of one file, from a list row or a tile: a preview (a photo's or a video's thumbnail,
// else the file's category icon; a tap opens the viewer for photos, videos, audio, documents the viewer has a
// renderer for, and files of no known kind, which open there when they are text), the file's details, and
// Download ZIP, Send again and Delete as the file's state allows.
// A video or song this browser plays has a Play button that plays it right in the sheet, reading the file only
// then: a received one from its stored pages, a sent one from the File this page still holds.
export function openFileDetails(options: FileDetailsOptions): void {
    const { context, actions, record } = options;
    const category = categoryOf(record);
    let thumbUrl: string | undefined;
    let mediaUrl: string | undefined;
    let isClosed = false;

    const deleteAsync = async (): Promise<void> => {
        if (await actions.deleteReceivedAsync(record)) {
            context.notifyDataChanged();
            options.onChanged?.();
        }
    };

    // Each action closes the sheet first, so its confirmation or toast shows over the list.
    const actionButton = (
        id: string,
        label: TranslationKey,
        icon: string,
        tone: string,
        run: () => void,
    ): HTMLElement => {
        const button = h('button', {
            class: tone.length === 0 ? 'button' : `button ${tone}`,
            dataset: { action: id },
            attrs: { type: 'button' },
            children: [h('span', { class: 'button-icon', html: icon }), h('span', { translation: label })],
        });
        button.addEventListener('click', () => {
            sheet.close();
            run();
        });

        return button;
    };
    const allowed = new Set(rowActionsFor(record, context).map(action => action.id));
    const buttons = [
        canDownloadZip(record)
            ? actionButton('download-zip', 'details.downloadZip', ICONS.download, 'button-primary', () => {
                void actions.downloadZipAsync([record.fileId], record.sessionId);
            })
            : null,
        allowed.has('send-again')
            ? actionButton('send-again', 'details.sendAgain', ICONS.retry, '', () => {
                void actions.sendAgainAsync(record);
            })
            : null,
        allowed.has('delete')
            ? actionButton('delete', 'common.delete', ICONS.trash, 'button-danger', () => void deleteAsync())
            : null,
    ].filter(button => button != null);

    const releaseUrls = (): void => {
        for (const url of [thumbUrl, mediaUrl]) {
            if (url != null) {
                URL.revokeObjectURL(url);
            }
        }

        thumbUrl = undefined;
        mediaUrl = undefined;
    };

    const createIcon = (): HTMLElement => h('span', {
        class: 'files-details-icon',
        children: [createFileIcon(category)],
    });

    // The icon until the thumbnail is ready, and again when this browser can't draw it.
    const face = h('span', { class: 'files-details-face', children: [createIcon()] });

    const loadThumbnailAsync = async (): Promise<void> => {
        const blob = await context.client.getThumbnailAsync(fileRef(record)).catch(() => undefined);
        if (blob == null || isClosed) {
            return;
        }

        const url = URL.createObjectURL(blob);
        thumbUrl = url;
        face.replaceChildren(createThumbImage({
            src: url,
            className: 'files-details-thumb',
            onBroken: () => {
                URL.revokeObjectURL(url);
                thumbUrl = undefined;
                face.replaceChildren(createIcon());
            },
        }));
    };

    // A video or song this page can read whole, not damaged, in a format this browser plays.
    const canPlay = (category === 'video' || category === 'audio')
        && record.note !== 'damaged'
        && canShowMedia(context, record);

    // A document the viewer has a renderer for, which this page can read: its preview says Open.
    const opensAsDocument = !isPreviewCategory(category)
        && record.note !== 'damaged'
        && documentKindOf(record.mime, record.name) != null
        && isReadableHere(context, record);

    // The viewer, when the sheet was opened from a list: full size for photos and videos, and whatever the
    // viewer makes of the rest.
    const createViewButton = (className: string): HTMLElement | undefined => {
        const { onView } = options;
        if (onView == null || !mayOpenInViewer(category)) {
            return undefined;
        }

        const isPicture = category === 'image' || category === 'video';
        const label: Translation = {
            key: isPicture ? 'details.viewFullSize' : 'details.openInViewer',
            params: { name: record.name },
        };

        return h('button', {
            class: className,
            dataset: { action: 'view', ...(opensAsDocument ? { opens: 'document' } : {}) },
            translatedAttrs: { 'aria-label': label },
            attrs: { type: 'button' },
            children: [
                face,
                opensAsDocument ? h('span', { class: 'files-details-open', translation: 'details.open' }) : null,
            ],
            on: {
                click: () => {
                    sheet.close();
                    onView();
                },
            },
        });
    };

    const showMessage = (preview: HTMLElement, message: DisplayText): void => {
        preview.dataset.state = 'message';
        preview.replaceChildren(createIcon(), h('p', { class: 'files-details-message', ...displayText(message) }));
    };

    const createPlayer = (preview: HTMLElement, src: string): HTMLMediaElement => {
        const player = category === 'video'
            ? h('video', {
                class: 'files-details-video',
                attrs: {
                    'src': src,
                    'poster': thumbUrl,
                    'controls': true,
                    'playsinline': true,
                    'preload': 'metadata',
                    'aria-label': record.name,
                },
            })
            : h('audio', {
                class: 'files-details-audio',
                attrs: { 'src': src, 'controls': true, 'preload': 'metadata', 'aria-label': record.name },
            });
        // A file this browser turns out not to play gives way to the icon, never to a broken player.
        player.addEventListener('error', () => {
            if (!isClosed) {
                showMessage(preview, CANNOT_PLAY_TEXT);
            }
        });

        return player;
    };

    const playAsync = async (preview: HTMLElement, play: HTMLButtonElement): Promise<void> => {
        play.disabled = true;
        play.setAttribute('aria-busy', 'true');
        let file: File | undefined;
        try {
            file = await readFileAsync(context, record);
        } catch (error) {
            if (!isClosed) {
                const message = isVerifyFailed(error)
                    ? reportDamaged(context, record.name, record.sessionId)
                    : CANNOT_OPEN_TEXT;
                showMessage(preview, message);
            }

            return;
        }

        if (isClosed) {
            return;
        }

        if (file == null) {
            showMessage(preview, CANNOT_OPEN_TEXT);

            return;
        }

        mediaUrl = URL.createObjectURL(typedForPreview(file, record.mime, record.name));
        const player = createPlayer(preview, mediaUrl);
        preview.dataset.state = 'playing';
        preview.replaceChildren(...(category === 'audio' ? [createIcon(), player] : [player]));
        player.focus();
        // Started by the tap; where the browser wants a tap of its own, its controls take it.
        void player.play().catch(() => undefined);
    };

    const createPreview = (): HTMLElement => {
        if (record.hasThumbnail) {
            void loadThumbnailAsync();
        }

        if (!canPlay) {
            return createViewButton('files-details-preview')
                ?? h('div', { class: 'files-details-preview', children: [face] });
        }

        const play = h('button', {
            class: 'files-details-play',
            html: ICONS.play,
            dataset: { action: 'play' },
            translatedAttrs: { 'aria-label': { key: 'details.play', params: { name: record.name } } },
            attrs: { type: 'button' },
        });
        const preview = h('div', {
            class: 'files-details-preview',
            dataset: { category },
            children: [createViewButton('files-details-view') ?? face, play],
        });
        play.addEventListener('click', () => {
            void playAsync(preview, play);
        });

        return preview;
    };

    const sheet = openFilesSheet({
        context,
        title: record.name,
        className: 'files-details',
        children: [
            createPreview(),
            h('dl', { class: 'file-details', children: describe(context, record) }),
            buttons.length === 0 ? null : h('div', { class: 'files-sheet-actions', children: buttons }),
        ],
        onClose: () => {
            isClosed = true;
            releaseUrls();
        },
    });
}
