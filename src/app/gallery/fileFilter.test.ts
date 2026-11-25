import { afterEach, describe, expect, it } from 'vitest';
import type { FileRecord, GalleryItem, GalleryStatus, MediaKind } from '../../client/clientTypes.js';
import type { FileCategory } from '../../media/fileCategory.js';
import { t } from '../localization/translations.js';
import { buttonByText, createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import { createFileRecord, createSession } from '../testing/fakeClient.js';
import { FILES_VIEW_KEY } from './filesPanel.js';
import {
    activeCount,
    filterLabels,
    filterStatusOf,
    filterTypeOf,
    matchesFilter,
    statusChoicesFor,
    TYPE_CHOICES,
    withShow,
} from './fileFilter.js';
import type { FileFilter, FilterStatus, FilterType } from './fileFilter.js';

// Show and the Type and Status filters of the View & filter sheet, over the session's one list.

let harness: TestApp | undefined;

function item(fileId: string, kind: MediaKind, status: GalleryStatus, direction: 'in' | 'out' = 'in'): GalleryItem {
    return {
        fileId,
        sessionId: 'session-1',
        direction,
        name: `${fileId}.bin`,
        mime: 'application/octet-stream',
        size: 1000,
        kind,
        status,
        hasThumbnail: false,
        hasData: direction === 'in',
    };
}

const ITEMS: readonly GalleryItem[] = [
    item('photo-new', 'image', 'received'),
    item('photo-saved', 'image', 'saved'),
    item('video-new', 'video', 'received'),
    item('doc-failed', 'other', 'failed'),
    item('sent-photo', 'image', 'sent', 'out'),
    item('queued-video', 'video', 'queued', 'out'),
];

async function openAsync(options: TestAppOptions = {}, view: 'list' | 'tiles' = 'tiles'): Promise<TestApp> {
    localStorage.setItem(FILES_VIEW_KEY, view);
    harness = createTestApp({
        ...options,
        client: { sessions: [createSession()], gallery: [{ day: '2026-11-23', items: [...ITEMS] }], ...options.client },
    });
    await harness.app.startAsync();
    harness.app.navigate({ name: 'session', sessionId: 'session-1' });
    await settleAsync(300);

    return harness;
}

function panel(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.files-panel') ?? root;
}

function viewButton(root: HTMLElement): HTMLButtonElement | null {
    return panel(root).querySelector<HTMLButtonElement>('[data-action="view"]');
}

function sheet(): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1);
}

function toggle(label: string): void {
    const option = [...(sheet()?.querySelectorAll<HTMLLabelElement>('.filter-option') ?? [])]
        .find(row => row.textContent === label);
    option?.querySelector<HTMLInputElement>('input')?.click();
}

function show(choice: 'all' | 'in' | 'out'): void {
    sheet()?.querySelector<HTMLButtonElement>(`.segment[data-choice="${choice}"]`)?.click();
}

function statusBoxes(): Array<string | null> {
    return [...(sheet()?.querySelectorAll('.files-sheet-checks:last-of-type .filter-option') ?? [])]
        .map(option => option.textContent);
}

function shownCells(root: HTMLElement): string[] {
    return [...panel(root).querySelectorAll<HTMLElement>('.gallery-cell')].map(cell => cell.dataset.fileId ?? '');
}

function filter(overrides: Partial<FileFilter> = {}): FileFilter {
    return { show: 'all', types: new Set(), statuses: new Set(), ...overrides };
}

describe('matchesFilter', () => {
    it('adds up within a group, narrows across groups, and shows everything with nothing checked', () => {
        // Arrange
        const photosOrVideos = filter({ types: new Set<FilterType>(['image', 'video']) });
        const newPhotos = filter({
            types: new Set<FilterType>(['image']),
            statuses: new Set<FilterStatus>(['not-downloaded']),
        });

        // Act & Assert
        expect(matchesFilter(photosOrVideos, { direction: 'in', category: 'video', status: 'failed' })).toBe(true);
        expect(matchesFilter(photosOrVideos, { direction: 'in', category: 'other', status: 'failed' })).toBe(false);
        expect(matchesFilter(newPhotos, { direction: 'in', category: 'image', status: 'not-downloaded' })).toBe(true);
        expect(matchesFilter(newPhotos, { direction: 'in', category: 'image', status: 'downloaded' })).toBe(false);
        expect(matchesFilter(filter(), { direction: 'out', category: 'other', status: undefined })).toBe(true);
    });

    it('keeps one side under Received or Sent, and both under All', () => {
        // Arrange
        const sides = [filter(), filter({ show: 'in' }), filter({ show: 'out' })];

        // Act
        const kept = sides.map(side => (['in', 'out'] as const)
            .filter(direction => matchesFilter(side, { direction, category: 'image', status: undefined })));

        // Assert
        expect(kept).toEqual([['in', 'out'], ['in'], ['out']]);
    });
});

describe('the Type boxes', () => {
    it('offer Photos, Videos, Audio, Documents and Other files, in that order', () => {
        // Act
        const labels = TYPE_CHOICES.map(choice => `${choice.id}:${t(choice.label)}`);

        // Assert
        expect(labels).toEqual(['image:Photos', 'video:Videos', 'audio:Audio', 'document:Documents', 'other:Other files']);
    });

    it('count archives as Other files and every other category as itself', () => {
        // Act
        const types = (['image', 'video', 'audio', 'document', 'archive', 'other'] as const).map(filterTypeOf);

        // Assert
        expect(types).toEqual(['image', 'video', 'audio', 'document', 'other', 'other']);
    });

    it('match a file by its category', () => {
        // Arrange
        const audioOrDocuments = filter({ types: new Set<FilterType>(['audio', 'document']) });
        const otherFiles = filter({ types: new Set<FilterType>(['other']) });
        const matches = (chosen: FileFilter, category: FileCategory): boolean => matchesFilter(chosen, {
            direction: 'in',
            category,
            status: undefined,
        });

        // Act & Assert
        expect(matches(audioOrDocuments, 'audio')).toBe(true);
        expect(matches(audioOrDocuments, 'document')).toBe(true);
        expect(matches(audioOrDocuments, 'image')).toBe(false);
        expect(matches(audioOrDocuments, 'archive')).toBe(false);
        expect(matches(otherFiles, 'archive')).toBe(true);
        expect(matches(otherFiles, 'other')).toBe(true);
        expect(matches(otherFiles, 'document')).toBe(false);
    });
});

describe('the Status boxes', () => {
    it('offer both sides’ statuses under All, received ones first, and each side’s own under Received or Sent', () => {
        // Act
        const labels = (['all', 'in', 'out'] as const)
            .map(side => statusChoicesFor(side).map(choice => t(choice.label)));

        // Assert
        expect(labels).toEqual([
            ['Not downloaded', 'Downloaded', 'Failed', 'Sent', 'Not sent yet'],
            ['Not downloaded', 'Downloaded', 'Failed'],
            ['Sent', 'Not sent yet', 'Failed'],
        ]);
    });

    it('drop the boxes the new side can’t match when Show changes, and keep the rest', () => {
        // Arrange
        const chosen = filter({
            types: new Set<FilterType>(['image']),
            statuses: new Set<FilterStatus>(['not-sent', 'failed', 'downloaded']),
        });

        // Act
        const sent = withShow(chosen, 'out');

        // Assert
        expect(sent.show).toBe('out');
        expect([...sent.types]).toEqual(['image']);
        expect([...sent.statuses].sort()).toEqual(['failed', 'not-sent']);
    });
});

describe('filterLabels', () => {
    it('names Show, then the checked boxes in the sheet’s order, with the side’s own status words', () => {
        // Arrange
        const chosen = filter({
            show: 'out',
            types: new Set<FilterType>(['other', 'image']),
            statuses: new Set<FilterStatus>(['failed', 'not-sent']),
        });

        // Act
        const labels = filterLabels(chosen).map(label => t(label));

        // Assert
        expect(labels).toEqual(['Sent', 'Photos', 'Other files', 'Not sent yet', 'Failed']);
        expect(filterLabels(filter())).toEqual([]);
    });

    it('counts Received or Sent as a filter as much as a box', () => {
        // Act
        const counts = [
            filter(),
            filter({ show: 'in' }),
            filter({ show: 'out', types: new Set<FilterType>(['image']) }),
        ].map(activeCount);

        // Assert
        expect(counts).toEqual([0, 1, 2]);
    });
});

describe('filterStatusOf', () => {
    it('counts a damaged received copy as Failed, and reads the item otherwise', () => {
        // Arrange
        const received = item('a', 'image', 'received');
        const damaged: FileRecord = createFileRecord({
            fileId: 'a',
            direction: 'in',
            state: 'done',
            hasData: true,
            note: 'damaged',
        });

        // Act
        const statuses = [
            filterStatusOf(received, damaged),
            filterStatusOf(received, undefined),
            filterStatusOf(item('s', 'image', 'sent', 'out'), undefined),
        ];

        // Assert
        expect(statuses).toEqual(['failed', 'not-downloaded', 'sent']);
    });
});

describe('View & filter over the session’s list', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        localStorage.clear();
        document.querySelectorAll('.dialog-layer').forEach(layer => layer.replaceChildren());
    });

    it('opens on Show: All with every file, received and sent', async () => {
        // Arrange
        const { root } = await openAsync();

        // Act
        viewButton(root)?.click();
        const pressed = sheet()?.querySelector('.segment[aria-pressed="true"]')?.textContent;
        const labels = [...(sheet()?.querySelectorAll('.files-sheet-label') ?? [])].map(label => label.textContent);

        // Assert
        expect(pressed).toBe('All');
        expect(labels).toEqual(['Show', 'Group by', 'Show as', 'Type', 'Status']);
        expect(shownCells(root)).toEqual(ITEMS.map(file => file.fileId));
    });

    it('filters at once from Show and the Type and Status boxes, naming the count on the button', async () => {
        // Arrange
        const { root } = await openAsync();
        const button = viewButton(root);

        // Act
        button?.click();
        show('in');
        toggle('Photos');
        toggle('Videos');
        const photosOrVideos = shownCells(root);
        toggle('Not downloaded');
        const newMedia = shownCells(root);

        // Assert
        expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
        expect(photosOrVideos).toEqual(['photo-new', 'photo-saved', 'video-new']);
        expect(newMedia).toEqual(['photo-new', 'video-new']);
        expect(button?.textContent).toBe('View and filter, 4 filters on');
        expect(panel(root).querySelector('.files-filtered-text')?.textContent)
            .toBe('Filtered: Received · Photos · Videos · Not downloaded');
    });

    it('clears all filters at once, Show back to All, and Select all acts on the filtered view only', async () => {
        // Arrange
        const { root } = await openAsync();
        viewButton(root)?.click();
        show('in');
        toggle('Videos');
        sheet()?.querySelector<HTMLButtonElement>('[data-action="done"]')?.click();

        // Act
        buttonByText(panel(root), 'Select')?.click();
        buttonByText(panel(root), 'Select all')?.click();
        const selectedCount = panel(root).querySelector('.selection-count')?.textContent;
        viewButton(root)?.click();
        const clear = sheet()?.querySelector<HTMLButtonElement>('[data-action="clear-filters"]');
        const wasDisabled = clear?.disabled;
        clear?.click();

        // Assert
        expect(selectedCount).toBe('1 selected');
        expect(wasDisabled).toBe(false);
        expect(clear?.disabled).toBe(true);
        expect(sheet()?.querySelector('.segment[aria-pressed="true"]')?.textContent).toBe('All');
        expect(shownCells(root)).toEqual(ITEMS.map(file => file.fileId));
        expect(viewButton(root)?.textContent).toBe('View and filter');
    });

    it('closes with Escape, Done or ×, each time back on the View & filter button', async () => {
        // Arrange
        const { root } = await openAsync();
        const button = viewButton(root);
        const closedBy: Array<{ isOpen: boolean; isFocused: boolean }> = [];
        const ways: ReadonlyArray<() => void> = [
            () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
            () => sheet()?.querySelector<HTMLButtonElement>('[data-action="done"]')?.click(),
            () => sheet()?.querySelector<HTMLButtonElement>('.files-sheet-close')?.click(),
        ];

        // Act
        for (const close of ways) {
            button?.focus();
            button?.click();
            close();
            closedBy.push({
                isOpen: document.querySelector('.files-view-sheet') != null,
                isFocused: document.activeElement === button,
            });
        }

        // Assert
        expect(closedBy).toEqual([
            { isOpen: false, isFocused: true },
            { isOpen: false, isFocused: true },
            { isOpen: false, isFocused: true },
        ]);
    });

    it('offers the side’s own statuses under Sent, and drops a box Received can’t match', async () => {
        // Arrange
        const { root } = await openAsync();
        viewButton(root)?.click();
        const all = statusBoxes();

        // Act
        show('out');
        const sent = statusBoxes();
        toggle('Not sent yet');
        const queued = shownCells(root);
        show('in');

        // Assert
        expect(all).toEqual(['Not downloaded', 'Downloaded', 'Failed', 'Sent', 'Not sent yet']);
        expect(sent).toEqual(['Sent', 'Not sent yet', 'Failed']);
        expect(queued).toEqual(['queued-video']);
        expect(statusBoxes()).toEqual(['Not downloaded', 'Downloaded', 'Failed']);
        expect(shownCells(root)).toEqual(['photo-new', 'photo-saved', 'video-new', 'doc-failed']);
        expect(panel(root).querySelector('.files-filtered-text')?.textContent).toBe('Filtered: Received');
    });

    it('counts Sent as a filter: the dot and "Filtered: Sent", no Select, and Clear back to All', async () => {
        // Arrange
        const { root } = await openAsync();
        viewButton(root)?.click();
        show('out');
        sheet()?.querySelector<HTMLButtonElement>('[data-action="done"]')?.click();
        const select = panel(root).querySelector<HTMLButtonElement>('[data-action="select"]');
        const filtered = {
            cells: shownCells(root),
            dot: panel(root).querySelector<HTMLElement>('.files-view-dot')?.hidden,
            line: panel(root).querySelector('.files-filtered-text')?.textContent,
            isSelectHidden: select?.hidden,
        };

        // Act
        panel(root).querySelector<HTMLButtonElement>('[data-action="clear-filtered"]')?.click();
        viewButton(root)?.click();

        // Assert
        expect(filtered).toEqual({
            cells: ['sent-photo', 'queued-video'],
            dot: false,
            line: 'Filtered: Sent',
            isSelectHidden: true,
        });
        expect(shownCells(root)).toEqual(ITEMS.map(file => file.fileId));
        expect(panel(root).querySelector<HTMLElement>('.files-filtered')?.hidden).toBe(true);
        expect(select?.hidden).toBe(false);
        expect(sheet()?.querySelector('.segment[aria-pressed="true"]')?.textContent).toBe('All');
    });

    it('ends selecting when Show turns to Sent', async () => {
        // Arrange
        const { root } = await openAsync();
        buttonByText(panel(root), 'Select')?.click();
        panel(root).querySelector<HTMLElement>('.gallery-cell[data-file-id="photo-new"]')?.click();

        // Act
        viewButton(root)?.click();
        show('out');

        // Assert
        expect(panel(root).dataset.selecting).toBe('false');
        expect(panel(root).querySelector<HTMLElement>('.selection-bar')?.hidden).toBe(true);
    });

    it('keeps the filter when the sheet opens again', async () => {
        // Arrange
        const { root } = await openAsync();
        viewButton(root)?.click();
        show('in');
        toggle('Failed');
        sheet()?.querySelector<HTMLButtonElement>('[data-action="done"]')?.click();

        // Act
        viewButton(root)?.click();
        const checked = [...(sheet()?.querySelectorAll<HTMLLabelElement>('.filter-option') ?? [])]
            .filter(option => option.querySelector('input')?.checked === true)
            .map(option => option.textContent);
        const pressed = [...(sheet()?.querySelectorAll('.segment[aria-pressed="true"]') ?? [])]
            .map(segment => segment.textContent);

        // Assert
        expect(checked).toEqual(['Failed']);
        expect(pressed).toEqual(['Received', 'Month', 'Tiles']);
        expect(shownCells(root)).toEqual(['doc-failed']);
    });
});

describe('Filter over received files in the list', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        localStorage.clear();
        document.querySelectorAll('.dialog-layer').forEach(layer => layer.replaceChildren());
    });

    function received(fileId: string, kind: MediaKind, overrides: Partial<FileRecord> = {}): FileRecord {
        return createFileRecord({ fileId, name: `${fileId}.bin`, kind, direction: 'in', state: 'done', hasData: true, ...overrides });
    }

    function listed(root: HTMLElement): Array<string | undefined> {
        return [...panel(root).querySelectorAll<HTMLElement>('.file-row')].map(row => row.dataset.fileId);
    }

    it('filters the list the same way, a damaged copy counting as Failed', async () => {
        // Arrange
        const files = [
            received('p', 'image'),
            received('v', 'video', { savedAt: 1 }),
            received('o', 'other'),
            received('x', 'image', { note: 'damaged' }),
        ];
        const { root } = await openAsync({ client: { files, gallery: [] } }, 'list');

        // Act
        viewButton(root)?.click();
        toggle('Downloaded');
        const downloaded = listed(root);
        toggle('Downloaded');
        toggle('Failed');
        const failed = listed(root);
        toggle('Failed');
        toggle('Photos');
        toggle('Other files');
        sheet()?.querySelector<HTMLButtonElement>('[data-action="done"]')?.click();
        buttonByText(panel(root), 'Select')?.click();
        buttonByText(panel(root), 'Select all received')?.click();

        // Assert
        expect(downloaded).toEqual(['v']);
        expect(failed).toEqual(['x']);
        expect(listed(root).sort()).toEqual(['o', 'p', 'x']);
        expect(panel(root).querySelector('.selection-count')?.textContent).toBe('3 selected');
    });

    it('shows Audio, Documents and Other files by the file’s category, the one its icon shows', async () => {
        // Arrange
        const files = [
            received('photo', 'image', { name: 'IMG_1.JPG', mime: 'image/jpeg' }),
            received('song', 'other', { name: 'Αθηναίισσα.mp3', mime: 'audio/mpeg' }),
            received('voice', 'other', { name: 'voice.m4a', mime: '' }),
            received('report', 'other', { name: 'report.pdf', mime: 'application/pdf' }),
            received('sheet', 'other', { name: 'budget.xlsx', mime: '' }),
            received('zip', 'other', { name: 'photos.zip', mime: 'application/zip' }),
            received('bin', 'other', { name: 'firmware.bin', mime: 'application/octet-stream' }),
        ];
        const { root } = await openAsync({ client: { files, gallery: [] } }, 'list');

        // Act
        viewButton(root)?.click();
        toggle('Audio');
        const audio = listed(root).sort();
        toggle('Audio');
        toggle('Documents');
        const documents = listed(root).sort();
        toggle('Documents');
        toggle('Other files');
        const other = listed(root).sort();
        toggle('Audio');
        const labels = panel(root).querySelector('.files-filtered-text')?.textContent;
        const icons = [...panel(root).querySelectorAll<HTMLElement>('.file-row .file-icon')]
            .map(icon => icon.dataset.category);

        // Assert
        expect(audio).toEqual(['song', 'voice']);
        expect(documents).toEqual(['report', 'sheet']);
        expect(other).toEqual(['bin', 'zip']);
        expect(labels).toBe('Filtered: Audio · Other files');
        expect(icons.sort()).toEqual(['archive', 'audio', 'audio', 'other']);
    });
});
