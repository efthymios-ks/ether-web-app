import type { FileRecord, GalleryItem } from '../../client/clientTypes.js';
import { documentKindOf } from '../../media/documentKind.js';
import type { DocumentKind } from '../../media/documentKind.js';
import { isPreviewCategory } from '../../media/fileCategory.js';
import type { FileCategory } from '../../media/fileCategory.js';
import { mediaTypeOf } from '../../media/mediaKind.js';
import type { AppContext } from '../appContext.js';
import type { DocumentRendererTable } from '../documents/documentRenderers.js';
import { createDocumentStage } from '../documents/documentStage.js';
import type { DocumentStage } from '../documents/documentStage.js';
import { displayText, h, setDisplayText, setTranslation } from '../dom.js';
import { categoryOf, createFileIcon } from '../fileIcon.js';
import { formatClock, formatCoordinates, formatSize, formatTakenAt } from '../format.js';
import { ICONS } from '../icons.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';
import { createMapsLink } from '../mapsLink.js';
import type { FileActions } from '../transfers/fileActions.js';
import { isVerifyFailed, reportDamaged } from '../transfers/fileErrors.js';
import { fileRef } from '../transfers/fileRef.js';
import { canShowMedia, documentKindForAsync, isReadableHere, readFileAsync, typedForPreview } from './fileOpening.js';

// GL-06: one full-size item at a time (plus its neighbours), swipe or arrow keys, details and actions.
// Photos show full size, videos and audio play with the browser's controls, and text, PDFs and TIFF pictures
// open through their document renderers (documents/documentRenderers.ts); a file of an unknown type opens as
// text when its bytes read as text. Nothing opens by itself (SP-06): a file is read only when it is shown.
// A format this browser can't show or play, and every other kind of file, shows its category's icon (RX-06).
// What opens is a received file with its stored pages, or a sent one while this page still holds its File.

export interface GalleryViewerOptions {
    readonly context: AppContext;
    readonly actions: FileActions;
    readonly sessionId: string;
    readonly items: readonly GalleryItem[];
    readonly index: number;
    readonly onChanged: () => void;
    // Test seam for the document renderers.
    readonly documentRenderers?: DocumentRendererTable;
}

const SWIPE_DISTANCE = 50;
const CANNOT_SHOW_TEXT: Translation = Object.freeze({ key: 'viewer.cannotShow' });
const CANNOT_PLAY_TEXT: Translation = Object.freeze({ key: 'viewer.cannotPlay' });
const NO_PREVIEW_TEXT: Translation = Object.freeze({ key: 'viewer.noPreview' });
const THUMBNAIL_ONLY_TEXT: Translation = Object.freeze({ key: 'viewer.thumbnailOnly' });
const DETAILS_ONLY_TEXT: Translation = Object.freeze({ key: 'viewer.detailsOnly' });

interface LoadedMedia {
    readonly file?: File;
    // An object URL for an <img>, <video> or <audio>: the whole file, or only its thumbnail.
    readonly url?: string;
    // Set when the file opens through a document renderer instead.
    readonly documentKind?: DocumentKind;
    // The stored copy no longer matches its hash ('verify-failed').
    readonly isDamaged?: boolean;
}

function isEditable(target: EventTarget | null): boolean {
    return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

export function openGalleryViewer(options: GalleryViewerOptions): void {
    const { context, actions, sessionId } = options;
    const items = [...options.items];
    const loaded = new Map<string, Promise<LoadedMedia>>();
    const urls = new Map<string, string>();
    const records = new Map<string, FileRecord>();
    let index = Math.max(0, Math.min(items.length - 1, options.index));
    let recordsLoaded: Promise<void> | undefined;
    let documentStage: DocumentStage | undefined;
    let isClosed = false;

    const position = h('span', { class: 'viewer-position', attrs: { 'aria-live': 'polite' } });
    const name = h('h3', { class: 'viewer-name' });
    const stage = h('div', { class: 'viewer-stage' });
    const details = h('dl', { class: 'viewer-details' });
    const actionBar = h('div', { class: 'viewer-actions' });
    const status = h('p', { class: 'save-status', attrs: { role: 'status', hidden: true } });
    const previous = h('button', {
        class: 'icon-button viewer-previous',
        html: ICONS.chevronLeft,
        translatedAttrs: { 'aria-label': 'common.previous', 'data-tooltip': 'common.previous' },
        attrs: { type: 'button' },
        on: { click: () => show(index - 1) },
    });
    const next = h('button', {
        class: 'icon-button viewer-next',
        html: ICONS.chevronRight,
        translatedAttrs: { 'aria-label': 'common.next', 'data-tooltip': 'common.next' },
        attrs: { type: 'button' },
        on: { click: () => show(index + 1) },
    });
    const closeButton = h('button', {
        class: 'icon-button',
        html: ICONS.close,
        translatedAttrs: { 'aria-label': 'common.close', 'data-tooltip': 'common.close' },
        attrs: { type: 'button' },
    });
    const content = h('div', {
        class: 'viewer',
        children: [
            h('div', { class: 'viewer-bar', children: [position, name, closeButton] }),
            h('div', { class: 'viewer-body', children: [previous, stage, next] }),
            h('section', {
                class: 'viewer-info',
                translatedAttrs: { 'aria-label': 'common.details' },
                children: [details, status, actionBar],
            }),
        ],
    });

    // A line under the details, e.g. after Download ZIP; none hides it.
    const setStatus = (text: DisplayText | undefined, tone: 'info' | 'ok' | 'warn' | 'fail' = 'info'): void => {
        setDisplayText(status, text ?? '');
        status.dataset.tone = tone;
        status.hidden = text == null;
    };

    const loadRecordsAsync = (): Promise<void> => {
        recordsLoaded ??= (async () => {
            const directions = [...new Set(items.map(item => item.direction))];
            for (const direction of directions) {
                const list = await context.client.listFilesAsync({ sessionId, direction });
                for (const record of list) {
                    records.set(`${record.direction}:${record.fileId}`, record);
                }
            }
        })();

        return recordsLoaded;
    };

    const canShowFull = (item: GalleryItem): boolean => canShowMedia(context, item);

    const loadAsync = (item: GalleryItem): Promise<LoadedMedia> => {
        const key = `${item.direction}:${item.fileId}`;
        const existing = loaded.get(key);
        if (existing != null) {
            return existing;
        }

        const promise = (async (): Promise<LoadedMedia> => {
            try {
                const file = await readFileAsync(context, item);
                if (file != null) {
                    if (isClosed) {
                        return { file };
                    }

                    if (canShowFull(item)) {
                        const url = URL.createObjectURL(typedForPreview(file, item.mime, item.name));
                        urls.set(key, url);

                        return { file, url };
                    }

                    const documentKind = await documentKindForAsync(file, categoryOf(item), item.mime, item.name);

                    return documentKind == null ? { file } : { file, documentKind };
                }

                const thumbnail = item.hasThumbnail ? await context.client.getThumbnailAsync(fileRef(item)) : undefined;
                if (thumbnail == null || isClosed) {
                    return {};
                }

                const url = URL.createObjectURL(thumbnail);
                urls.set(key, url);

                return { url };
            } catch (error) {
                return isVerifyFailed(error) ? { isDamaged: true } : {};
            }
        })();
        loaded.set(key, promise);

        return promise;
    };

    // GL-02: only the current item and its neighbours keep object URLs.
    const releaseFar = (): void => {
        const keep = new Set([index - 1, index, index + 1]
            .map(position => items[position])
            .filter((item): item is GalleryItem => item != null)
            .map(item => `${item.direction}:${item.fileId}`));
        for (const [key, url] of urls) {
            if (!keep.has(key)) {
                URL.revokeObjectURL(url);
                urls.delete(key);
                loaded.delete(key);
            }
        }
    };

    const iconFallback = (category: FileCategory, text: DisplayText): HTMLElement => h('div', {
        class: 'viewer-fallback',
        children: [
            h('span', { class: 'viewer-fallback-icon', children: [createFileIcon(category)] }),
            h('p', displayText(text)),
        ],
    });

    // Why an item has nothing to show: this device keeps only its thumbnail or only its details (sent files after
    // a reload, and received ones deleted from the app), its kind never previews, or this browser can't decode it.
    const fallbackText = (item: GalleryItem, category: FileCategory): Translation => {
        const opensSomewhere = isPreviewCategory(category) || documentKindOf(item.mime, item.name) != null;
        if (opensSomewhere && !isReadableHere(context, item)) {
            return item.hasThumbnail ? THUMBNAIL_ONLY_TEXT : DETAILS_ONLY_TEXT;
        }

        if (!isPreviewCategory(category)) {
            return NO_PREVIEW_TEXT;
        }

        return category === 'image' ? CANNOT_SHOW_TEXT : CANNOT_PLAY_TEXT;
    };

    const setStage = (showing: 'loading' | 'media' | 'document' | 'fallback', ...children: Node[]): void => {
        documentStage?.dispose();
        documentStage = undefined;
        stage.dataset.showing = showing;
        stage.replaceChildren(...children);
    };

    // A player this browser turns out not to manage gives way to the icon, never to a broken player.
    const playerFallback = (player: HTMLMediaElement, category: FileCategory): void => {
        player.addEventListener('error', () => {
            if (player.isConnected) {
                setStage('fallback', iconFallback(category, CANNOT_PLAY_TEXT));
            }
        });
    };

    const createAudioStage = (item: GalleryItem, url: string): HTMLElement => {
        const player = h('audio', {
            class: 'viewer-audio',
            attrs: { 'src': url, 'controls': true, 'preload': 'metadata', 'aria-label': item.name },
        });
        playerFallback(player, 'audio');

        return h('div', {
            class: 'viewer-audio-stage',
            children: [h('span', { class: 'viewer-fallback-icon', children: [createFileIcon('audio')] }), player],
        });
    };

    const renderDocument = (item: GalleryItem, file: File, kind: DocumentKind, category: FileCategory): void => {
        const opened = createDocumentStage({
            kind,
            file,
            name: item.name,
            logger: context.logger,
            createFallback: text => iconFallback(category, text),
            ...(options.documentRenderers == null ? {} : { renderers: options.documentRenderers }),
        });
        setStage('document', opened.element);
        documentStage = opened;
    };

    const renderMedia = (item: GalleryItem, media: LoadedMedia): void => {
        const category = categoryOf(item);
        if (media.isDamaged === true) {
            setStage('fallback', iconFallback(category, reportDamaged(context, item.name, sessionId)));

            return;
        }

        if (media.documentKind != null && media.file != null) {
            renderDocument(item, media.file, media.documentKind, category);

            return;
        }

        if (media.url == null) {
            setStage('fallback', iconFallback(category, fallbackText(item, category)));

            return;
        }

        if (category === 'video' && canShowFull(item)) {
            const video = h('video', {
                class: 'viewer-video',
                attrs: { src: media.url, controls: true, playsinline: true, preload: 'metadata' },
            });
            playerFallback(video, 'video');
            setStage('media', video);

            return;
        }

        if (category === 'audio' && canShowFull(item)) {
            setStage('media', createAudioStage(item, media.url));

            return;
        }

        // A drawing has no pixels of its own to fill the stage with, and is often dark lines on nothing.
        const isVector = mediaTypeOf(item.mime, item.name) === 'image/svg+xml' && canShowFull(item);
        const image = h('img', {
            class: isVector ? 'viewer-image viewer-vector' : 'viewer-image',
            attrs: { src: media.url, alt: item.name },
        });
        image.addEventListener('error', () => {
            if (image.isConnected) {
                setStage('fallback', iconFallback(category, CANNOT_SHOW_TEXT));
            }
        });
        setStage('media', image);
    };

    // A term and its value: a node, a value that is not translated (a date, a name), or a translation.
    const detailRow = (term: TranslationKey, value: Node | string | Translation): HTMLElement[] => [
        h('dt', { translation: term }),
        h('dd', {
            children: [typeof value === 'string' || value instanceof Node ? value : h('span', { translation: value })],
        }),
    ];

    const renderDetails = (item: GalleryItem): void => {
        const record = records.get(`${item.direction}:${item.fileId}`);
        const metadata = record?.metadata;
        const rows: HTMLElement[] = [...detailRow('viewer.terms.name', record?.relativePath ?? item.name)];
        if (metadata?.takenAt != null) {
            const taken = formatTakenAt(metadata.takenAt);
            rows.push(...detailRow('viewer.terms.taken', metadata.takenAtSource === 'file'
                ? { key: 'details.takenFromFile', params: { taken } }
                : taken));
        }

        if (metadata?.latitude != null && metadata.longitude != null) {
            rows.push(...detailRow('details.terms.location', h('span', {
                children: [
                    `${formatCoordinates(metadata.latitude, metadata.longitude)} `,
                    createMapsLink(metadata.latitude, metadata.longitude, 'viewer-map-link'),
                ],
            })));
        }

        const camera = [metadata?.make, metadata?.model].filter(part => part != null && part.length > 0).join(' ');
        if (camera.length > 0) {
            rows.push(...detailRow(
                'details.terms.camera',
                metadata?.lens == null ? camera : `${camera} · ${metadata.lens}`,
            ));
        }

        const dimensions = metadata?.width != null && metadata.height != null ? ` · ${metadata.width} × ${metadata.height}` : '';
        rows.push(...detailRow('details.terms.size', `${formatSize(item.size)}${dimensions}`));
        if (item.durationSeconds != null) {
            rows.push(...detailRow('details.terms.length', formatClock(item.durationSeconds)));
        }

        if (metadata?.tags != null && metadata.tags.length > 0) {
            rows.push(...detailRow('details.terms.tags', metadata.tags.join(', ')));
        }

        details.replaceChildren(...rows);
    };

    const renderActions = (item: GalleryItem, media: Promise<LoadedMedia>): void => {
        if (item.direction !== 'in' || !item.hasData) {
            actionBar.replaceChildren();

            return;
        }

        const zip = h('button', {
            class: 'button button-primary',
            dataset: { action: 'download-zip' },
            attrs: { type: 'button' },
            children: [
                h('span', { class: 'button-icon', html: ICONS.download }),
                h('span', { translation: 'viewer.downloadZip' }),
            ],
        });
        const zipAsync = async (): Promise<void> => {
            zip.disabled = true;
            try {
                if (await actions.downloadZipAsync([item.fileId], sessionId)) {
                    setStatus({ key: 'viewer.downloadedZip' }, 'ok');
                }
            } finally {
                zip.disabled = false;
            }
        };

        zip.addEventListener('click', () => {
            void zipAsync();
        });
        const remove = h('button', {
            class: 'button button-danger',
            attrs: { type: 'button' },
            children: [
                h('span', { class: 'button-icon', html: ICONS.trash }),
                h('span', { translation: 'common.delete' }),
            ],
            on: { click: () => void deleteAsync(item) },
        });
        actionBar.replaceChildren(zip, remove);
        const disableIfDamagedAsync = async (): Promise<void> => {
            zip.disabled = (await media).isDamaged === true;
        };

        void disableIfDamagedAsync();
    };

    const deleteAsync = async (item: GalleryItem): Promise<void> => {
        await loadRecordsAsync();
        const record = records.get(`${item.direction}:${item.fileId}`);
        if (record == null || !(await actions.deleteReceivedAsync(record))) {
            return;
        }

        items.splice(index, 1);
        options.onChanged();
        context.notifyDataChanged();
        if (items.length === 0) {
            handle.close();

            return;
        }

        show(Math.min(index, items.length - 1));
    };

    const show = (target: number): void => {
        if (target < 0 || target >= items.length) {
            return;
        }

        index = target;
        const item = items[index];
        if (item == null) {
            return;
        }

        setStatus(undefined);
        setTranslation(position, { key: 'viewer.position', params: { position: index + 1, total: items.length } });
        name.textContent = context.services.truncateMiddle(item.name, 48);
        name.title = item.name;
        previous.disabled = index === 0;
        next.disabled = index === items.length - 1;
        setStage('loading', h('span', { class: 'spinner', translatedAttrs: { 'aria-label': 'common.loading' } }));
        const media = loadAsync(item);
        renderActions(item, media);
        void (async () => {
            const result = await media;
            if (items[index] === item && !isClosed) {
                renderMedia(item, result);
            }
        })();
        void (async () => {
            await loadRecordsAsync();
            if (items[index] === item && !isClosed) {
                renderDetails(item);
            }
        })();
        renderDetails(item);
        for (const neighbour of [items[index - 1], items[index + 1]]) {
            if (neighbour != null && canShowFull(neighbour)) {
                void loadAsync(neighbour);
            }
        }

        releaseFar();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
        // In the password field of a protected document the arrows move the caret.
        if (isEditable(event.target)) {
            return;
        }

        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            show(index - 1);
        }

        if (event.key === 'ArrowRight') {
            event.preventDefault();
            show(index + 1);
        }
    };

    let swipeStart: { x: number; y: number } | undefined;
    stage.addEventListener('pointerdown', event => {
        // A mouse dragged across a document selects its text; only a finger swipes there.
        const isSelecting = event.pointerType === 'mouse' && stage.dataset.showing === 'document';
        swipeStart = isSelecting || isEditable(event.target) ? undefined : { x: event.clientX, y: event.clientY };
    });
    stage.addEventListener('pointerup', event => {
        if (swipeStart == null) {
            return;
        }

        const deltaX = event.clientX - swipeStart.x;
        const deltaY = event.clientY - swipeStart.y;
        swipeStart = undefined;
        if (Math.abs(deltaX) < SWIPE_DISTANCE || Math.abs(deltaY) > Math.abs(deltaX)) {
            return;
        }

        show(deltaX < 0 ? index + 1 : index - 1);
    });

    const cleanUp = (): void => {
        isClosed = true;
        documentStage?.dispose();
        documentStage = undefined;
        for (const url of urls.values()) {
            URL.revokeObjectURL(url);
        }

        urls.clear();
        loaded.clear();
    };

    const handle = context.dialogs.openModal({
        title: { key: 'viewer.title' },
        hideTitle: true,
        content,
        variant: 'fullscreen',
        onDismiss: cleanUp,
        initialFocus: closeButton,
    });
    closeButton.addEventListener('click', () => {
        cleanUp();
        handle.close();
    });
    handle.element.addEventListener('keydown', onKeyDown);
    show(index);
}
