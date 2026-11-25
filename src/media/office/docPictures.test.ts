import { describe, expect, it } from 'vitest';
import { createPictureReader, PICTURE_BYTES_LIMIT } from './docPictures.js';
import type { DocPictureReader, PictureSources } from './docPictures.js';
import { u32 } from './testing/compoundFixtures.js';
import {
    BLIP,
    blip,
    blipStoreEntry,
    drawingContent,
    floatingAnchors,
    picf,
    shape,
    TINY_PNG,
} from './testing/officeArtFixtures.js';

const NONE = Object.freeze({ offset: 0, length: 0 });

function sources(overrides: Partial<PictureSources>): PictureSources {
    return { wordDocument: new Uint8Array(), table: new Uint8Array(), anchors: NONE, drawings: NONE, ...overrides };
}

// Two inline pictures of the same size, one after the other in the Data stream.
function twoInlinePictures(): { readonly data: Uint8Array; readonly second: number } {
    const first = picf({
        width: 1500,
        height: 750,
        records: [shape({ id: 1, blipIndex: 1 }), blipStoreEntry({ blipType: 6, embedded: blip(BLIP.png, TINY_PNG) })],
    });

    return { data: Uint8Array.from([...first, ...first]), second: first.length };
}

describe('createPictureReader', () => {
    it('caps the bytes a document’s pictures take, showing those past the cap as placeholders', () => {
        // Arrange
        const { data, second } = twoInlinePictures();
        const reader = createPictureReader(sources({ data, byteLimit: TINY_PNG.length + 10 }));

        // Act
        const first = reader.inline(0);
        const past = reader.inline(second);

        // Assert
        expect(first.image?.bytes.length).toBe(TINY_PNG.length);
        expect(past).toMatchObject({ format: 'png', width: 100, height: 50 });
        expect(past.image).toBeUndefined();
        expect(PICTURE_BYTES_LIMIT).toBe(50 * 1024 * 1024);
    });

    it('reads a picture placed twice once, so it counts once against the cap', () => {
        // Arrange
        const delay = [0, ...blip(BLIP.png, TINY_PNG)];
        const shapes = [shape({ id: 2001, blipIndex: 1 }), shape({ id: 2002, blipIndex: 1 })];
        const anchors = floatingAnchors([
            { cp: 3, shapeId: 2001, left: 0, top: 0, right: 1500, bottom: 1500 },
            { cp: 9, shapeId: 2002, left: 0, top: 0, right: 3000, bottom: 1500 },
        ]);
        const entry = blipStoreEntry({ blipType: 6, delayOffset: 1, size: delay.length - 1 });
        const content = drawingContent([entry], shapes);
        const reader = createPictureReader(sources({
            wordDocument: Uint8Array.from(delay),
            table: Uint8Array.from([...anchors, ...content]),
            anchors: { offset: 0, length: anchors.length },
            drawings: { offset: anchors.length, length: content.length },
            byteLimit: TINY_PNG.length,
        }));

        // Act
        const first = reader.floating(3);
        const again = reader.floating(9);

        // Assert
        expect(first).toMatchObject({ layout: 'floating', format: 'png', width: 100, height: 100 });
        expect(again).toMatchObject({ width: 200, height: 100 });
        expect(again.image).toBe(first.image);
        expect(first.image).toBeDefined();
    });

    it('shows a placeholder for damaged or out-of-range data, never throwing', () => {
        // Arrange
        const { data } = twoInlinePictures();
        const badHeader = Uint8Array.from(picf({ width: 1500, height: 750, headerSize: 0x40, records: [] }));
        const badMode = Uint8Array.from(picf({ width: 1500, height: 750, mapMode: 8, records: [] }));
        const cut = data.subarray(0, 0x44 + 20);
        const inlineReaders: readonly (readonly [DocPictureReader, number])[] = [
            [createPictureReader(sources({ data })), data.length - 10],
            [createPictureReader(sources({ data })), -5],
            [createPictureReader(sources({ data: badHeader })), 0],
            [createPictureReader(sources({ data: badMode })), 0],
            [createPictureReader(sources({ data: cut })), 0],
            [createPictureReader(sources({})), 0],
        ];
        const anchor = floatingAnchors([{ cp: 1, shapeId: 5, left: 0, top: 0, right: 10, bottom: 10 }]);
        const table = Uint8Array.from([...anchor, ...u32(0xffffffff)]);
        const oneAnchor = { offset: 0, length: 34 };
        const floatingReaders = [
            createPictureReader(sources({ table, anchors: { offset: 0, length: 9999 } })),
            createPictureReader(sources({ table, anchors: oneAnchor, drawings: { offset: 34, length: 4 } })),
            createPictureReader(sources({ table, anchors: oneAnchor, drawings: { offset: 9000, length: 400 } })),
        ];

        // Act
        const inline = inlineReaders.map(([reader, location]) => reader.inline(location));
        const floating = floatingReaders.map(reader => reader.floating(1));

        // Assert
        for (const picture of [...inline, ...floating]) {
            expect(picture.kind).toBe('picture');
            expect(picture.format).toBeUndefined();
            expect(picture.image).toBeUndefined();
        }

        expect(inline.map(picture => picture.layout)).toEqual(new Array<string>(inline.length).fill('inline'));
        expect(floating.map(picture => picture.layout)).toEqual(new Array<string>(floating.length).fill('floating'));
    });

    it('keeps the image at its own size when the document’s size is out of range', () => {
        // Arrange
        const records = [shape({ id: 1, blipIndex: 1 }), blip(BLIP.png, TINY_PNG)];
        const data = Uint8Array.from(picf({ width: 0, height: 750, records }));

        // Act
        const picture = createPictureReader(sources({ data })).inline(0);

        // Assert
        expect(picture.format).toBe('png');
        expect(picture.width).toBeUndefined();
        expect(picture.height).toBeUndefined();
    });
});
