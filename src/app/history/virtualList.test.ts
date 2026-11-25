import { afterEach, describe, expect, it } from 'vitest';
import { createVirtualList } from './virtualList.js';
import type { VirtualList } from './virtualList.js';

// The reader's place: rows added above what they look at don't move it, and rows added below move nothing.
// Keyed rows: the rows that stay keep their element when the list changes around them.

interface Row {
    readonly id: string;
}

const ROW_HEIGHT = 50;
// The list starts this far into the scroller's content, e.g. under the peer bar and the picker buttons.
const LIST_OFFSET = 100;

let list: VirtualList<Row> | undefined;

function rows(ids: readonly string[]): Row[] {
    return ids.map(id => ({ id }));
}

// A scroller whose geometry the test controls, since the test DOM has no layout.
function setUp(keyed?: {
    readonly released: string[];
    readonly updated: string[];
}): { scroller: HTMLElement; list: VirtualList<Row> } {
    const scroller = document.createElement('div');
    let scrollTop = 0;
    Object.defineProperty(scroller, 'scrollTop', { get: () => scrollTop, set: (value: number) => (scrollTop = value), configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { get: () => 400, configurable: true });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);
    document.body.append(scroller);
    list = createVirtualList<Row>({
        scroller,
        rowHeight: () => ROW_HEIGHT,
        renderRow: row => Object.assign(document.createElement('div'), { textContent: row.id }),
        ...(keyed == null
            ? {}
            : {
                rowKey: (row: Row) => (row.id.startsWith('header') ? undefined : row.id),
                releaseRow: (_: HTMLElement, row: Row) => keyed.released.push(row.id),
                updateRow: (_: HTMLElement, row: Row, index: number) => keyed.updated.push(`${row.id}@${index}`),
            }),
    });
    const element = list.element;
    element.getBoundingClientRect = () => new DOMRect(0, LIST_OFFSET - scroller.scrollTop, 400, 0);
    scroller.append(element);

    return { scroller, list };
}

const keyOf = (row: Row): string => row.id;
const hasKey = (row: Row, key: string): boolean => row.id === key;

describe('keeping the reader’s place', () => {
    afterEach(() => {
        list?.dispose();
        list = undefined;
        document.body.replaceChildren();
    });

    it('keeps the row the reader looks at in the same spot when rows are added above it', () => {
        // Arrange
        const { scroller, list: virtual } = setUp();
        virtual.setRows(rows(['a', 'b', 'c', 'd', 'e', 'f']));
        scroller.scrollTop = LIST_OFFSET + 3 * ROW_HEIGHT + 10;
        const place = virtual.place(keyOf);

        // Act
        virtual.setRows(rows(['new-1', 'new-2', 'a', 'b', 'c', 'd', 'e', 'f']));
        if (place != null) {
            virtual.restorePlace(place, hasKey);
        }

        // Assert
        expect(place).toEqual({ key: 'd', offset: -10 });
        expect(scroller.scrollTop).toBe(LIST_OFFSET + 5 * ROW_HEIGHT + 10);
        expect(virtual.place(keyOf)).toEqual(place);
    });

    it('moves nothing when rows are added below, or while the list’s own top is still in view', () => {
        // Arrange
        const { scroller, list: virtual } = setUp();
        virtual.setRows(rows(['a', 'b', 'c', 'd']));
        scroller.scrollTop = LIST_OFFSET + ROW_HEIGHT;
        const inside = virtual.place(keyOf);
        scroller.scrollTop = 40;
        const above = virtual.place(keyOf);

        // Act
        virtual.setRows(rows(['a', 'b', 'c', 'd', 'e', 'f']));
        scroller.scrollTop = LIST_OFFSET + ROW_HEIGHT;
        if (inside != null) {
            virtual.restorePlace(inside, hasKey);
        }

        // Assert
        expect(above).toBeUndefined();
        expect(scroller.scrollTop).toBe(LIST_OFFSET + ROW_HEIGHT);
    });
});

describe('rows with keys', () => {
    afterEach(() => {
        list?.dispose();
        list = undefined;
        document.body.replaceChildren();
    });

    const elementOf = (virtual: VirtualList<Row>, id: string): HTMLElement | undefined => virtual.renderedRows()
        .find(rendered => rendered.row.id === id)?.element;

    it('keeps the elements of the rows that stay, at their new place, and brings them up to date', () => {
        // Arrange
        const calls = { released: [] as string[], updated: [] as string[] };
        const { list: virtual } = setUp(calls);
        virtual.setRows(rows(['a', 'b', 'c']));
        const before = { a: elementOf(virtual, 'a'), b: elementOf(virtual, 'b'), c: elementOf(virtual, 'c') };

        // Act
        virtual.setRows(rows(['new', 'a', 'b', 'c']));

        // Assert
        expect(elementOf(virtual, 'a')).toBe(before.a);
        expect(elementOf(virtual, 'b')).toBe(before.b);
        expect(elementOf(virtual, 'c')).toBe(before.c);
        expect(before.a?.style.getPropertyValue('inset-block-start')).toBe(`${ROW_HEIGHT}px`);
        expect(before.a?.isConnected).toBe(true);
        expect(calls).toEqual({ released: [], updated: ['a@1', 'b@2', 'c@3'] });
        expect(virtual.renderedRows().map(rendered => rendered.row.id)).toEqual(['new', 'a', 'b', 'c']);
        expect([...virtual.element.children].map(child => child.textContent)).toEqual(['new', 'a', 'b', 'c']);
    });

    it('releases only the rows that left the list', () => {
        // Arrange
        const calls = { released: [] as string[], updated: [] as string[] };
        const { list: virtual } = setUp(calls);
        virtual.setRows(rows(['a', 'b', 'c']));
        const gone = elementOf(virtual, 'b');
        const kept = elementOf(virtual, 'c');

        // Act
        virtual.setRows(rows(['a', 'c']));

        // Assert
        expect(calls.released).toEqual(['b']);
        expect(gone?.isConnected).toBe(false);
        expect(elementOf(virtual, 'c')).toBe(kept);
        expect(kept?.style.getPropertyValue('inset-block-start')).toBe(`${ROW_HEIGHT}px`);
    });

    it('draws a row without a key again, and a kept row that left the view goes', () => {
        // Arrange
        const calls = { released: [] as string[], updated: [] as string[] };
        const { list: virtual } = setUp(calls);
        virtual.setRows(rows(['header-1', 'a']));
        const header = elementOf(virtual, 'header-1');
        const file = elementOf(virtual, 'a');
        const above = rows(Array.from({ length: 40 }, (_, index) => `above-${index}`));

        // Act
        virtual.setRows(rows(['header-1', 'a']));
        const redrawn = elementOf(virtual, 'header-1');
        virtual.setRows([...above, { id: 'a' }]);

        // Assert
        expect(redrawn).not.toBe(header);
        expect(header?.isConnected).toBe(false);
        expect(calls.released).toEqual(['header-1', 'header-1', 'a']);
        expect(file?.isConnected).toBe(false);
        expect(elementOf(virtual, 'a')).toBeUndefined();
    });
});
