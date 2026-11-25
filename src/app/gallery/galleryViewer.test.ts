import { afterEach, describe, expect, it } from 'vitest';
import type { FileRecord, GalleryItem } from '../../client/clientTypes.js';
import { toGalleryItem } from '../../client/gallery.js';
import { mediaKindOf } from '../../media/mediaKind.js';
import { createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp } from '../testing/appHarness.js';
import type { DocumentRendererTable } from '../documents/documentRenderers.js';
import { DOCUMENT_RENDERERS } from '../documents/documentRenderers.js';
import { DocumentError } from '../documents/documentTypes.js';
import type { DocumentRenderer, DocumentRequest } from '../documents/documentTypes.js';
import { createFileRecord, createSession } from '../testing/fakeClient.js';
import type { FakeClientBehaviour } from '../testing/fakeClient.js';
import { createFileActions } from '../transfers/fileActions.js';
import { openGalleryViewer } from './galleryViewer.js';

// The one-item viewer (GL-06): photos full size, videos and audio with the browser's own controls, and every
// file that doesn't preview, or that this browser can't decode, as its category's icon with the reason.

let harness: TestApp | undefined;

function received(fileId: string, name: string, mime: string, overrides: Partial<FileRecord> = {}): FileRecord {
    return createFileRecord({
        fileId,
        name,
        mime,
        kind: mediaKindOf(mime, name),
        direction: 'in',
        state: 'done',
        hasData: true,
        size: 1_000_000,
        ...overrides,
    });
}

interface OpenOptions {
    readonly index?: number;
    readonly behaviour?: FakeClientBehaviour;
    readonly renderers?: DocumentRendererTable;
}

// The bytes of a file that reads as no text: the start of a PNG.
const BINARY = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);

async function openAsync(records: readonly FileRecord[], options: OpenOptions | number = {}): Promise<TestApp> {
    const { index = 0, behaviour, renderers } = typeof options === 'number' ? { index: options } : options;
    harness = createTestApp({
        client: { sessions: [createSession()], files: [...records], ...(behaviour == null ? {} : { behaviour }) },
    });
    await harness.app.startAsync();
    const context = harness.app.context;
    const items: GalleryItem[] = records.map(toGalleryItem);
    openGalleryViewer({
        context,
        actions: createFileActions(context),
        sessionId: 'session-1',
        items,
        index,
        onChanged: () => undefined,
        ...(renderers == null ? {} : { documentRenderers: renderers }),
    });
    await settleAsync();

    return harness;
}

// Until a renderer that loads in a chunk of its own has opened its file.
// Up to five seconds, for a renderer that loads lazily on a slow machine; a ready view returns at once.
async function waitForAsync(isReady: () => boolean): Promise<void> {
    for (let turn = 0; turn < 1000 && !isReady(); turn++) {
        await settleAsync(5);
    }
}

function stage(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.viewer-stage');
}

function next(): void {
    document.querySelector<HTMLButtonElement>('.viewer-next')?.click();
}

// What the stage shows: the player or picture's class, or the fallback's icon and words.
function shown(): string {
    const fallback = stage()?.querySelector('.viewer-fallback');
    if (fallback != null) {
        const category = fallback.querySelector<HTMLElement>('.file-icon')?.dataset.category;

        return `${category}: ${fallback.querySelector('p')?.textContent}`;
    }

    return stage()?.firstElementChild?.className ?? '';
}

describe('the viewer', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
    });

    it('plays a received song with the browser’s own controls under its icon, with its length', async () => {
        // Arrange
        const metadata = { durationSeconds: 187 };
        const song = received('song', 'Αθηναίισσα.mp3', 'audio/mpeg', { metadata });

        // Act
        const { client } = await openAsync([song]);
        const player = stage()?.querySelector<HTMLAudioElement>('audio');

        // Assert
        expect(stage()?.querySelector<HTMLElement>('.viewer-audio-stage .file-icon')?.dataset.category).toBe('audio');
        expect(player?.classList.contains('viewer-audio')).toBe(true);
        expect(player?.hasAttribute('controls')).toBe(true);
        expect(player?.getAttribute('preload')).toBe('metadata');
        expect(player?.getAttribute('src')).toMatch(/^blob:/);
        expect(player?.hasAttribute('autoplay')).toBe(false);
        expect(document.querySelector('.viewer-details')?.textContent).toContain('Length3:07');
        expect(client.callsTo('getReceivedFileAsync')).toHaveLength(1);
    });

    it('shows each file that doesn’t preview as its category’s icon, saying why', async () => {
        // Arrange
        const records = [
            received('pptx', 'talk.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
            received('zip', 'photos.zip', 'application/zip'),
            received('bin', 'firmware.bin', 'application/octet-stream'),
            received('flac', 'album.flac', 'audio/flac'),
            received('heic', 'IMG_1.HEIC', 'image/heic', { kind: 'image' }),
            received('sent', 'song.mp3', 'audio/mpeg', { direction: 'out', hasData: false }),
            received('gone', 'clip.mp4', 'video/mp4', { kind: 'video', hasData: false, hasThumbnail: false }),
        ];
        const seen: string[] = [];

        const behaviour = { receivedContent: { pptx: BINARY, bin: BINARY } };

        // Act
        await openAsync(records, { behaviour });
        for (let index = 0; index < records.length; index++) {
            await settleAsync();
            seen.push(shown());
            next();
        }

        // Assert
        expect(seen).toEqual([
            'document: There’s no preview for this kind of file.',
            'archive: There’s no preview for this kind of file.',
            'other: There’s no preview for this kind of file.',
            'audio: This browser can’t play this format.',
            'image: This browser can’t show this format.',
            'audio: Only the details are kept for this item.',
            'video: Only the details are kept for this item.',
        ]);
    });

    it('gives way to the icon when a video or a song turns out not to play', async () => {
        // Arrange
        await openAsync([
            received('clip', 'clip.mp4', 'video/mp4', { kind: 'video' }),
            received('song', 'song.mp3', 'audio/mpeg'),
        ]);
        const video = stage()?.querySelector('video');

        // Act
        video?.dispatchEvent(new Event('error'));
        const afterVideo = shown();
        next();
        await settleAsync();
        stage()?.querySelector('audio')?.dispatchEvent(new Event('error'));

        // Assert
        expect(video?.classList.contains('viewer-video')).toBe(true);
        expect(afterVideo).toBe('video: This browser can’t play this format.');
        expect(shown()).toBe('audio: This browser can’t play this format.');
    });

    it('shows a photo full size, and its icon when the picture can’t be drawn', async () => {
        // Arrange
        await openAsync([received('photo', 'IMG_2231.JPG', 'image/jpeg', { kind: 'image' })]);
        const image = stage()?.querySelector('img');

        // Act
        image?.dispatchEvent(new Event('error'));

        // Assert
        expect(image?.classList.contains('viewer-image')).toBe(true);
        expect(shown()).toBe('image: This browser can’t show this format.');
    });
    it('opens a text file as plain text, its markup shown as source and never run', async () => {
        // Arrange
        const page = '<h1>Title</h1><script>window.ran = true;</script>\n<img src=x onerror="window.ran = true">';
        const behaviour = { receivedContent: { page } };

        // Act
        await openAsync([received('page', 'page.txt', 'text/plain')], { behaviour });
        await waitForAsync(() => stage()?.querySelector('.text-document') != null);
        const text = stage()?.querySelector<HTMLElement>('.text-document');

        // Assert
        expect(stage()?.dataset.showing).toBe('document');
        expect(text?.textContent).toBe(page);
        expect(text?.querySelector('h1, script, img')).toBeNull();
        expect(text?.getAttribute('aria-label')).toBe('Text of page.txt');
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('opens a web page on its preview, Raw shows its source, and nothing of it runs', async () => {
        // Arrange
        const page = '<h1>Title</h1><script>window.ran = true;</script>\n<img src=x onerror="window.ran = true">';
        const behaviour = { receivedContent: { page } };
        await openAsync([received('page', 'page.html', 'text/html')], { behaviour });
        await waitForAsync(() => stage()?.querySelector('.markup-document') != null);
        const preview = stage()?.querySelector('.word-page');
        const shownFirst = [...(preview?.children ?? [])].map(element => element.localName);

        // Act
        stage()?.querySelector<HTMLButtonElement>('.markup-modes [data-mode="raw"]')?.click();
        const raw = stage()?.querySelector('.text-document')?.textContent;

        // Assert
        expect(shownFirst).toEqual(['h1', 'span']);
        expect(preview?.textContent).toBe('Title\nPicture');
        expect(raw).toBe(page);
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('opens a file of no known type as text when its bytes read as text, and not when they don’t', async () => {
        // Arrange
        const records = [
            received('readme', 'README', 'application/octet-stream'),
            received('blob', 'data.bin', 'application/octet-stream'),
        ];
        const behaviour = { receivedContent: { readme: 'Καλημέρα\nPlain words.', blob: BINARY } };
        const seen: string[] = [];

        // Act
        await openAsync(records, { behaviour });
        await waitForAsync(() => stage()?.querySelector('.text-document') != null);
        seen.push(stage()?.querySelector('.text-document')?.textContent ?? shown());
        next();
        await settleAsync();
        seen.push(shown());

        // Assert
        expect(seen).toEqual(['Καλημέρα\nPlain words.', 'other: There’s no preview for this kind of file.']);
    });

    it('opens a PDF through its renderer, and says when only the start of a document shows', async () => {
        // Arrange
        const requests: DocumentRequest[] = [];
        const pdf: DocumentRenderer = {
            renderAsync: async request => {
                requests.push(request);

                const element = document.createElement('canvas');

                return { element, note: 'A note under the pages.', dispose: () => undefined };
            },
        };

        // Act
        await openAsync([received('report', 'report.pdf', 'application/pdf')], { renderers: rendererTable({ pdf }) });
        await settleAsync();

        // Assert
        expect(requests.map(request => request.name)).toEqual(['report.pdf']);
        expect(stage()?.querySelector('.document-stage canvas')).not.toBeNull();
        expect(stage()?.querySelector('.document-note')?.textContent).toBe('A note under the pages.');
        expect(document.querySelector('[data-action="download-zip"]')).not.toBeNull();
    });

    it('asks for a protected document’s password in the stage, again after a wrong one, and opens it', async () => {
        // Arrange
        const tried: string[] = [];
        const pdf: DocumentRenderer = {
            renderAsync: async request => {
                let reason: 'needed' | 'incorrect' = 'needed';
                for (;;) {
                    const password = await request.askPasswordAsync(reason);
                    tried.push(password ?? '(cancel)');
                    if (password === 'secret') {
                        return { element: document.createElement('canvas'), dispose: () => undefined };
                    }

                    reason = 'incorrect';
                }
            },
        };
        await openAsync([received('locked', 'locked.pdf', 'application/pdf')], { renderers: rendererTable({ pdf }) });
        await settleAsync();
        const title = stage()?.querySelector('.password-prompt-title')?.textContent;

        // Act
        typePassword('wrong');
        await settleAsync();
        const retry = stage()?.querySelector('.password-prompt-message')?.textContent;
        typePassword('secret');
        await settleAsync();

        // Assert
        expect(title).toBe('This document is protected with a password');
        expect(retry).toBe('That password is incorrect. Try again.');
        expect(tried).toEqual(['wrong', 'secret']);
        expect(stage()?.querySelector('.password-prompt')).toBeNull();
        expect(stage()?.querySelector('.document-stage canvas')).not.toBeNull();
    });

    it('keeps a protected document closed after Cancel, with a way back to the password', async () => {
        // Arrange
        const pdf: DocumentRenderer = {
            renderAsync: async request => {
                await request.askPasswordAsync('needed');

                throw new DocumentError('password-cancelled', 'The PDF needs its password to open.');
            },
        };
        await openAsync([received('locked', 'locked.pdf', 'application/pdf')], { renderers: rendererTable({ pdf }) });
        await settleAsync();

        // Act
        stage()?.querySelector<HTMLButtonElement>('[data-action="password-cancel"]')?.click();
        await settleAsync();
        const closed = stage()?.querySelector('.password-prompt')?.textContent;
        stage()?.querySelector<HTMLButtonElement>('[data-action="password-retry"]')?.click();
        await settleAsync();

        // Assert
        expect(closed).toContain('It stays closed until its password is entered.');
        expect(stage()?.querySelector('.password-prompt-input')).not.toBeNull();
        expect(document.activeElement).toBe(stage()?.querySelector('.password-prompt-input'));
    });

    it('leaves the arrow keys to the password field, and moves on with them elsewhere', async () => {
        // Arrange
        const pdf: DocumentRenderer = {
            renderAsync: request => request.askPasswordAsync('needed').then(() => {
                throw new DocumentError('password-cancelled', 'closed');
            }),
        };
        const records = [
            received('locked', 'locked.pdf', 'application/pdf'),
            received('photo', 'IMG_1.JPG', 'image/jpeg', { kind: 'image' }),
        ];
        await openAsync(records, { renderers: rendererTable({ pdf }) });
        await settleAsync();
        const input = stage()?.querySelector<HTMLInputElement>('.password-prompt-input');

        // Act
        input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const inField = document.querySelector('.viewer-position')?.textContent;
        const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        document.querySelector('.viewer')?.dispatchEvent(arrow);
        await settleAsync();

        // Assert
        expect(inField).toBe('1 of 2');
        expect(document.querySelector('.viewer-position')?.textContent).toBe('2 of 2');
        expect(stage()?.querySelector('.viewer-image')).not.toBeNull();
    });

    it('says a document too large for this device can’t be previewed, and still offers the download', async () => {
        // Arrange
        let wasRead = false;
        const pdf: DocumentRenderer = {
            maxBytes: 1000,
            renderAsync: async () => {
                wasRead = true;

                return { element: document.createElement('div'), dispose: () => undefined };
            },
        };

        // Act
        await openAsync([received('big', 'big.pdf', 'application/pdf')], {
            renderers: rendererTable({ pdf }),
            behaviour: { receivedContent: { big: new Uint8Array(2000) } },
        });
        await settleAsync();

        // Assert
        expect(shown()).toBe('document: Too large to preview here.');
        expect(wasRead).toBe(false);
        expect(document.querySelector('[data-action="download-zip"]')).not.toBeNull();
    });

    it('lets go of a document when the viewer moves on', async () => {
        // Arrange
        let disposed = 0;
        const pdf: DocumentRenderer = {
            renderAsync: async () => ({ element: document.createElement('div'), dispose: () => disposed++ }),
        };
        await openAsync(
            [
                received('report', 'report.pdf', 'application/pdf'),
                received('photo', 'IMG_1.JPG', 'image/jpeg', { kind: 'image' }),
            ],
            { renderers: rendererTable({ pdf }) },
        );
        await settleAsync();

        // Act
        next();
        await settleAsync();

        // Assert
        expect(disposed).toBe(1);
    });

    it('shows an SVG as a picture through an <img>, never inline', async () => {
        // Arrange
        const drawing = '<svg xmlns="http://www.w3.org/2000/svg"><script>window.ran = true;</script></svg>';

        // Act
        await openAsync([received('logo', 'logo.svg', 'image/svg+xml', { kind: 'image' })], {
            behaviour: { receivedContent: { logo: drawing } },
        });
        await settleAsync();
        const image = stage()?.querySelector<HTMLImageElement>('img');

        // Assert
        expect(image?.classList.contains('viewer-vector')).toBe(true);
        expect(image?.getAttribute('src')).toMatch(/^blob:/);
        expect(stage()?.querySelector('svg')).toBeNull();
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('plays a sent song while this page holds its file, and keeps only its details after that', async () => {
        // Arrange
        const sent = received('sent', 'song.mp3', 'audio/mpeg', { direction: 'out', hasData: false });
        const behaviour = { sentFiles: { sent: new File(['song'], 'song.mp3', { type: 'audio/mpeg' }) } };

        // Act
        await openAsync([sent], { behaviour });
        await settleAsync();
        const player = stage()?.querySelector('audio');
        harness?.dispose();
        await openAsync([sent]);
        await settleAsync();

        // Assert
        expect(player?.getAttribute('src')).toMatch(/^blob:/);
        expect(shown()).toBe('audio: Only the details are kept for this item.');
    });

    it('opens Google Maps for a photo’s location', async () => {
        // Arrange
        const metadata = { latitude: 37.9715, longitude: 23.7257 };
        const photo = received('photo', 'IMG_1.JPG', 'image/jpeg', { kind: 'image', metadata });

        // Act
        await openAsync([photo]);
        const link = document.querySelector<HTMLAnchorElement>('.viewer-map-link');

        // Assert
        expect(link?.getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=37.9715,23.7257');
        expect(link?.target).toBe('_blank');
        expect(link?.rel).toContain('noopener');
    });
});

// The real renderers, with the given ones in their place.
function rendererTable(
    renderers: Partial<Record<keyof DocumentRendererTable, DocumentRenderer>>,
): DocumentRendererTable {
    return {
        ...DOCUMENT_RENDERERS,
        ...Object.fromEntries(Object.entries(renderers).map(([kind, renderer]) => [kind, async () => renderer])),
    };
}

function typePassword(password: string): void {
    const input = stage()?.querySelector<HTMLInputElement>('.password-prompt-input');
    if (input != null) {
        input.value = password;
    }

    stage()?.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
}
