import { afterEach, describe, expect, it } from 'vitest';
import {
    canPreview,
    extensionOf,
    mediaKindOf,
    mediaTypeOf,
    normalizeMime,
    previewTypeOf,
    probePreviewSupportAsync,
} from './mediaKind.js';

describe('mediaKindOf', () => {
    it('trusts the MIME type when it names an image or a video', () => {
        // Act
        const kinds = [
            mediaKindOf('image/heic', 'IMG_1.HEIC'),
            mediaKindOf('video/quicktime', 'IMG_2.MOV'),
            mediaKindOf('application/pdf', 'scan.jpg'),
        ];

        // Assert
        expect(kinds).toEqual(['image', 'video', 'other']);
    });

    it('falls back to the extension when the MIME type is missing or generic', () => {
        // Act
        const kinds = [
            mediaKindOf('', 'IMG_1.HEIC'),
            mediaKindOf('application/octet-stream', 'clip.mov'),
            mediaKindOf('', 'notes.txt'),
            mediaKindOf('', 'README'),
            mediaKindOf('', 'song.mp3'),
        ];

        // Assert
        expect(kinds).toEqual(['image', 'video', 'other', 'other', 'other']);
    });

    it('knows the wider set of picture and video extensions, and leaves .ts to TypeScript', () => {
        // Arrange
        const pictures = ['logo.svg', 'favicon.ico', 'photo.jfif', 'anim.apng', 'scan.tif', 'old.jp2', 'frame.dib'];
        const videos = ['clip.ogv', 'clip.3g2', 'clip.mpg', 'clip.m2ts', 'clip.wmv', 'clip.flv', 'clip.3gpp'];

        // Act
        const kinds = [...pictures, ...videos, 'main.ts'].map(name => mediaKindOf('', name));

        // Assert
        expect(kinds).toEqual([...pictures.map(() => 'image'), ...videos.map(() => 'video'), 'other']);
    });
});

describe('normalizeMime', () => {
    it('lower-cases, drops parameters and maps aliases', () => {
        // Act
        const types = [
            normalizeMime('Image/JPG'),
            normalizeMime('video/mp4; codecs="avc1"'),
            normalizeMime('audio/x-m4a'),
            normalizeMime('audio/MP3'),
            normalizeMime('audio/x-wav'),
        ];

        // Assert
        expect(types).toEqual(['image/jpeg', 'video/mp4', 'audio/mp4', 'audio/mpeg', 'audio/wav']);
    });

    it('maps the other names of icons, TIFF, Matroska, MPEG, AAC and Ogg to one type each', () => {
        // Act
        const types = [
            normalizeMime('image/vnd.microsoft.icon'),
            normalizeMime('image/x-tiff'),
            normalizeMime('image/apng'),
            normalizeMime('video/matroska'),
            normalizeMime('audio/matroska'),
            normalizeMime('video/vnd.dlna.mpeg-tts'),
            normalizeMime('audio/aacp'),
            normalizeMime('audio/vorbis'),
            normalizeMime('audio/x-m4b'),
        ];

        // Assert
        expect(types).toEqual([
            'image/x-icon',
            'image/tiff',
            'image/png',
            'video/x-matroska',
            'audio/x-matroska',
            'video/mp2t',
            'audio/aac',
            'audio/ogg',
            'audio/mp4',
        ]);
    });
});

describe('mediaTypeOf', () => {
    it('keeps a named MIME type and reads the extension only without one', () => {
        // Act
        const types = [
            mediaTypeOf('audio/x-m4a', 'voice.m4a'),
            mediaTypeOf('', 'voice.M4A'),
            mediaTypeOf('application/octet-stream', 'take.flac'),
            mediaTypeOf('', 'IMG_1.heic'),
            mediaTypeOf('application/pdf', 'scan.jpg'),
            mediaTypeOf('', 'notes.txt'),
        ];

        // Assert
        expect(types).toEqual(['audio/mp4', 'audio/mp4', 'audio/flac', 'image/heic', 'application/pdf', '']);
    });
});

describe('extensionOf', () => {
    it('reads the text after the last dot in lower case, and nothing without a dot', () => {
        // Act
        const extensions = ['Song.MP3', 'archive.tar.gz', 'README', '.bashrc'].map(extensionOf);

        // Assert
        expect(extensions).toEqual(['mp3', 'gz', '', 'bashrc']);
    });
});

describe('canPreview', () => {
    afterEach(async () => {
        await probePreviewSupportAsync({ canPlayMedia: () => false, canDecodeImageAsync: async () => false });
    });

    it('previews the image types every engine decodes, SVG and icons included, and nothing else unprobed', () => {
        // Arrange
        const types = [
            'image/jpeg',
            'image/png',
            'image/apng',
            'image/svg+xml',
            'image/vnd.microsoft.icon',
            'image/heic',
            'image/tiff',
            'video/mp4',
            'audio/mpeg',
            'text/plain',
        ];

        // Act
        const answers = types.map(mime => canPreview(mime));

        // Assert
        expect(answers).toEqual([true, true, true, true, true, false, false, false, false, false]);
    });

    it('previews HEIC, QuickTime and audio only where the probe says the engine decodes or plays them', async () => {
        // Arrange
        const playable = new Set(['video/quicktime', 'video/mp4', 'audio/mpeg', 'audio/mp4']);
        const probe = {
            canPlayMedia: (mime: string) => playable.has(mime),
            canDecodeImageAsync: async (mime: string) => mime === 'image/heic',
        };

        // Act
        await probePreviewSupportAsync(probe);

        // Assert
        expect(canPreview('image/heic')).toBe(true);
        expect(canPreview('image/heif')).toBe(false);
        expect(canPreview('video/quicktime')).toBe(true);
        expect(canPreview('video/webm')).toBe(false);
        expect(canPreview('audio/mpeg')).toBe(true);
        expect(canPreview('audio/x-m4a')).toBe(true);
        expect(canPreview('audio/flac')).toBe(false);
    });

    it('asks about audio and video types with canPlayType and about images by decoding', async () => {
        // Arrange
        const played: string[] = [];
        const decoded: string[] = [];
        const probe = {
            canPlayMedia: (mime: string) => {
                played.push(mime);

                return false;
            },
            canDecodeImageAsync: async (mime: string) => {
                decoded.push(mime);

                return false;
            },
        };

        // Act
        await probePreviewSupportAsync(probe);

        // Assert
        expect(played).toContain('audio/mpeg');
        expect(played).toContain('video/quicktime');
        expect(played.every(mime => mime.startsWith('audio/') || mime.startsWith('video/'))).toBe(true);
        expect(decoded).toEqual(['image/avif', 'image/heic', 'image/heif', 'image/jxl', 'image/tiff', 'image/jp2']);
    });

    it('asks about the wider set of containers: Ogg and MPEG video, 3GPP2, AIFF, CAF, AC-3 and Matroska', async () => {
        // Arrange
        const played: string[] = [];
        const probe = {
            canPlayMedia: (mime: string) => {
                played.push(mime);

                return false;
            },
            canDecodeImageAsync: async () => false,
        };

        // Act
        await probePreviewSupportAsync(probe);

        // Assert
        expect(played).toEqual(expect.arrayContaining([
            'video/ogg',
            'video/mpeg',
            'video/mp2t',
            'video/3gpp2',
            'video/x-matroska',
            'audio/x-matroska',
            'audio/aiff',
            'audio/x-caf',
            'audio/ac3',
            'audio/amr',
        ]));
    });

    it('previews a format only this engine has, by its type, its alias or its extension', async () => {
        // Arrange
        const supported = new Set(['image/tiff', 'video/ogg', 'video/3gpp2', 'audio/aiff', 'audio/x-caf']);
        await probePreviewSupportAsync({
            canPlayMedia: mime => supported.has(mime),
            canDecodeImageAsync: async mime => supported.has(mime),
        });

        // Act
        const answers = [
            canPreview('image/tiff', 'scan.tif'),
            canPreview('', 'scan.TIFF'),
            canPreview('video/ogg', 'clip.ogv'),
            canPreview('', 'clip.3g2'),
            canPreview('audio/x-aiff', 'take.aif'),
            canPreview('', 'voice.caf'),
            canPreview('', 'old.wmv'),
            canPreview('', 'old.flv'),
        ];

        // Assert
        expect(answers).toEqual([true, true, true, true, true, true, false, false]);
    });

    it('plays Matroska as WebM where the engine answers for WebM only', async () => {
        // Arrange
        await probePreviewSupportAsync({
            canPlayMedia: mime => mime === 'video/webm' || mime === 'audio/webm',
            canDecodeImageAsync: async () => false,
        });

        // Act
        const types = [
            previewTypeOf('video/x-matroska', 'film.mkv'),
            previewTypeOf('', 'film.mkv'),
            previewTypeOf('video/matroska', 'film.mkv'),
            previewTypeOf('', 'album.mka'),
            previewTypeOf('video/webm', 'screen.webm'),
            previewTypeOf('video/mp4', 'clip.mp4'),
        ];

        // Assert
        expect(types).toEqual(['video/webm', 'video/webm', 'video/webm', 'audio/webm', 'video/webm', undefined]);
        expect(canPreview('', 'film.mkv')).toBe(true);
    });

    it('plays QuickTime as MP4 where the engine answers for MP4 only, and under its own type where it plays it', async () => {
        // Arrange
        const probeFor = (playable: readonly string[]) => ({
            canPlayMedia: (mime: string) => playable.includes(mime),
            canDecodeImageAsync: async () => false,
        });

        // Act
        await probePreviewSupportAsync(probeFor(['video/mp4']));
        const asMp4 = [previewTypeOf('video/quicktime', 'IMG_2231.MOV'), previewTypeOf('', 'clip.mov')];
        await probePreviewSupportAsync(probeFor(['video/mp4', 'video/quicktime']));
        const asItself = previewTypeOf('video/quicktime', 'IMG_2231.MOV');
        await probePreviewSupportAsync(probeFor([]));
        const unplayable = previewTypeOf('video/quicktime', 'IMG_2231.MOV');

        // Assert
        expect(asMp4).toEqual(['video/mp4', 'video/mp4']);
        expect(asItself).toBe('video/quicktime');
        expect(unplayable).toBeUndefined();
    });

    it('keeps Matroska under its own type where the engine says it plays it', async () => {
        // Arrange
        await probePreviewSupportAsync({
            canPlayMedia: mime => mime === 'video/x-matroska',
            canDecodeImageAsync: async () => false,
        });

        // Act & Assert
        expect(previewTypeOf('', 'film.mkv')).toBe('video/x-matroska');
    });

    it('reads the extension of a file without a MIME type', async () => {
        // Arrange
        await probePreviewSupportAsync({
            canPlayMedia: mime => mime === 'audio/mpeg',
            canDecodeImageAsync: async () => false,
        });

        // Act
        const answers = [
            canPreview('', 'song.mp3'),
            canPreview('application/octet-stream', 'photo.PNG'),
            canPreview('', 'take.flac'),
            canPreview('', 'notes.txt'),
            canPreview(''),
        ];

        // Assert
        expect(answers).toEqual([true, true, false, false, false]);
    });

    it('treats a failing image probe as not decodable', async () => {
        // Arrange
        const probe = {
            canPlayMedia: () => false,
            canDecodeImageAsync: async () => {
                throw new Error('blocked');
            },
        };

        // Act
        await probePreviewSupportAsync(probe);

        // Assert
        expect(canPreview('image/avif')).toBe(false);
    });

    it('skips probing outside a browser', async () => {
        // Act
        await probePreviewSupportAsync();

        // Assert
        expect(canPreview('image/heic')).toBe(false);
    });
});
