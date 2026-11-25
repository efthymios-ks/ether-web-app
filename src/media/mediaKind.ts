import type { MediaKind } from './metadataTypes.js';

// The type each extension stands for, for photos, videos and audio, whose kind and preview depend on it.
// Some pickers (Windows without a HEIF codec, files without a known type) report no MIME type.
// `.ts` is left out: it is far more often TypeScript than an MPEG transport stream. `.mts` stays a video, as
// camcorders write it, though TypeScript modules use it too.
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jpe: 'image/jpeg',
    jfif: 'image/jpeg',
    pjpeg: 'image/jpeg',
    pjp: 'image/jpeg',
    png: 'image/png',
    apng: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
    avif: 'image/avif',
    bmp: 'image/bmp',
    dib: 'image/bmp',
    ico: 'image/x-icon',
    cur: 'image/x-icon',
    svg: 'image/svg+xml',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    dng: 'image/x-adobe-dng',
    jxl: 'image/jxl',
    jp2: 'image/jp2',
    j2k: 'image/jp2',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    qt: 'video/quicktime',
    '3gp': 'video/3gpp',
    '3gpp': 'video/3gpp',
    '3g2': 'video/3gpp2',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    ogv: 'video/ogg',
    mpg: 'video/mpeg',
    mpeg: 'video/mpeg',
    mpe: 'video/mpeg',
    m2ts: 'video/mp2t',
    mts: 'video/mp2t',
    avi: 'video/x-msvideo',
    wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    m4b: 'audio/mp4',
    m4r: 'audio/mp4',
    aac: 'audio/aac',
    adts: 'audio/aac',
    wav: 'audio/wav',
    wave: 'audio/wav',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    spx: 'audio/ogg',
    weba: 'audio/webm',
    mka: 'audio/x-matroska',
    aif: 'audio/aiff',
    aiff: 'audio/aiff',
    aifc: 'audio/aiff',
    caf: 'audio/x-caf',
    ac3: 'audio/ac3',
    wma: 'audio/x-ms-wma',
    amr: 'audio/amr',
    mid: 'audio/midi',
    midi: 'audio/midi',
});

// Other names engines and pickers use for the same type; canPlayType answers for the standard name.
// An animated PNG is a PNG to every decoder, which shows at least its first frame.
const MIME_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    'image/jpg': 'image/jpeg',
    'image/pjpeg': 'image/jpeg',
    'image/x-png': 'image/png',
    'image/apng': 'image/png',
    'image/x-ms-bmp': 'image/bmp',
    'image/vnd.microsoft.icon': 'image/x-icon',
    'image/ico': 'image/x-icon',
    'image/tif': 'image/tiff',
    'image/x-tiff': 'image/tiff',
    'video/x-m4v': 'video/mp4',
    'video/3gp': 'video/3gpp',
    'video/matroska': 'video/x-matroska',
    'video/mkv': 'video/x-matroska',
    'video/mpg': 'video/mpeg',
    'video/x-mpeg': 'video/mpeg',
    'video/vnd.dlna.mpeg-tts': 'video/mp2t',
    'video/avi': 'video/x-msvideo',
    'video/msvideo': 'video/x-msvideo',
    'audio/mp3': 'audio/mpeg',
    'audio/x-mp3': 'audio/mpeg',
    'audio/mpeg3': 'audio/mpeg',
    'audio/x-mpeg-3': 'audio/mpeg',
    'audio/m4a': 'audio/mp4',
    'audio/x-m4a': 'audio/mp4',
    'audio/x-m4b': 'audio/mp4',
    'audio/mp4a-latm': 'audio/mp4',
    'audio/x-aac': 'audio/aac',
    'audio/aacp': 'audio/aac',
    'audio/x-hx-aac-adts': 'audio/aac',
    'audio/x-wav': 'audio/wav',
    'audio/wave': 'audio/wav',
    'audio/vnd.wave': 'audio/wav',
    'audio/x-pn-wav': 'audio/wav',
    'audio/x-flac': 'audio/flac',
    'audio/opus': 'audio/ogg',
    'audio/vorbis': 'audio/ogg',
    'audio/x-ogg': 'audio/ogg',
    'audio/matroska': 'audio/x-matroska',
    'audio/x-aiff': 'audio/aiff',
    'audio/aif': 'audio/aiff',
    'audio/mid': 'audio/midi',
    'audio/x-midi': 'audio/midi',
});

const GENERIC_MIME_TYPES = new Set(['', 'application/octet-stream']);

// SP-06: types every supported engine decodes. SVG and icon files are pictures an <img> draws; an SVG in an
// <img> runs no script and loads nothing from outside the file.
const BASELINE_PREVIEW_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/bmp',
    'image/x-icon',
    'image/svg+xml',
]);

// RX-06: decodable or playable only on some engines (HEIC, TIFF and QuickTime on Safari, AVIF on newer ones,
// FLAC, Ogg, WebM and AIFF where the engine has the codec). Only what the browser itself decodes counts here:
// the app ships no audio or video codecs of its own.
export const PROBED_PREVIEW_TYPES = Object.freeze([
    'image/avif',
    'image/heic',
    'image/heif',
    'image/jxl',
    'image/tiff',
    'image/jp2',
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-matroska',
    'video/ogg',
    'video/3gpp',
    'video/3gpp2',
    'video/mpeg',
    'video/mp2t',
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/wav',
    'audio/flac',
    'audio/ogg',
    'audio/webm',
    'audio/x-matroska',
    'audio/aiff',
    'audio/x-caf',
    'audio/ac3',
    'audio/amr',
]);

// Containers an engine plays under a sibling's name only. Matroska is the format WebM is cut from, and QuickTime
// the one MP4 grew out of: Chrome and Edge play the .mov files phones and cameras write (H.264, or HEVC where the
// device decodes it) yet answer canPlayType for MP4 only. Such a file goes to the player under the sibling's type;
// one with other codecs (ProRes, say) fails there, and the player gives way to the icon.
const STAND_IN_TYPES: Readonly<Record<string, string>> = Object.freeze({
    'video/x-matroska': 'video/webm',
    'audio/x-matroska': 'audio/webm',
    'video/quicktime': 'video/mp4',
});

const probedPreviewTypes = new Set<string>();

export interface PreviewProbe {
    // An audio or video type this engine plays (HTMLMediaElement.canPlayType).
    canPlayMedia(mime: string): boolean;
    canDecodeImageAsync(mime: string): Promise<boolean>;
}

export function normalizeMime(mime: string): string {
    const type = (mime.split(';')[0] ?? '').trim().toLowerCase();

    return MIME_ALIASES[type] ?? type;
}

// The lower-case text after the name's last dot, or '' without one.
export function extensionOf(name: string): string {
    const dot = name.lastIndexOf('.');

    return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

// The file's type for its kind and its preview: the MIME type when the picker named one,
// else the type its extension stands for.
export function mediaTypeOf(mime: string, name: string): string {
    const type = normalizeMime(mime);
    if (!GENERIC_MIME_TYPES.has(type)) {
        return type;
    }

    return MEDIA_TYPE_BY_EXTENSION[extensionOf(name)] ?? type;
}

export function mediaKindOf(mime: string, name: string): MediaKind {
    const type = mediaTypeOf(mime, name);
    if (type.startsWith('image/')) {
        return 'image';
    }

    if (type.startsWith('video/')) {
        return 'video';
    }

    return 'other';
}

// RX-06 / SP-06: true only for image, video and audio types this browser decodes or plays; the rest get an icon.
// Without a MIME type, the name's extension decides.
export function canPreview(mime: string, name = ''): boolean {
    return previewTypeOf(mime, name) != null;
}

// The type a preview's <img>, <video> or <audio> is given: the file's own when this browser decodes or plays it,
// the type that stands in for it when only that one plays, and undefined when the file can't preview.
export function previewTypeOf(mime: string, name = ''): string | undefined {
    const type = mediaTypeOf(mime, name);
    if (BASELINE_PREVIEW_TYPES.has(type) || probedPreviewTypes.has(type)) {
        return type;
    }

    const standIn = STAND_IN_TYPES[type];

    return standIn != null && probedPreviewTypes.has(standIn) ? standIn : undefined;
}

// Fills the answers canPreview gives for engine-specific types; runs once at start-up.
export async function probePreviewSupportAsync(
    probe: PreviewProbe | undefined = createBrowserPreviewProbe(),
): Promise<void> {
    if (probe == null) {
        return;
    }

    const results = await Promise.all(PROBED_PREVIEW_TYPES.map(async mime => ({
        mime,
        isSupported: await isSupportedAsync(probe, mime),
    })));

    probedPreviewTypes.clear();
    for (const { mime, isSupported } of results) {
        if (isSupported) {
            probedPreviewTypes.add(mime);
        }
    }
}

async function isSupportedAsync(probe: PreviewProbe, mime: string): Promise<boolean> {
    try {
        return mime.startsWith('image/') ? await probe.canDecodeImageAsync(mime) : probe.canPlayMedia(mime);
    } catch {
        return false;
    }
}

const PROBE_TIMEOUT_MS = 1000;
const PROBE_FALLBACK_SOURCE = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

function createBrowserPreviewProbe(): PreviewProbe | undefined {
    if (typeof document === 'undefined') {
        return undefined;
    }

    return {
        canPlayMedia: mime => {
            const element = document.createElement(mime.startsWith('audio/') ? 'audio' : 'video');

            return element.canPlayType(mime) !== '';
        },
        canDecodeImageAsync: mime => canSelectImageTypeAsync(mime),
    };
}

// A <picture> skips a <source> whose type the engine can't decode,
// so the URL it picks answers the question without a sample file.
function canSelectImageTypeAsync(mime: string): Promise<boolean> {
    const candidate = `data:${mime};base64,AA==`;
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    const image = document.createElement('img');
    source.type = mime;
    source.srcset = candidate;
    picture.append(source);

    return new Promise(resolve => {
        const finish = (): void => {
            clearTimeout(timer);
            resolve(image.currentSrc === candidate);
        };
        const timer = setTimeout(finish, PROBE_TIMEOUT_MS);
        image.addEventListener('load', finish, { once: true });
        image.addEventListener('error', finish, { once: true });
        image.src = PROBE_FALLBACK_SOURCE;
        picture.append(image);
    });
}
