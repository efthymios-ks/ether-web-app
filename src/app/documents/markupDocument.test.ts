import { afterEach, describe, expect, it } from 'vitest';
import { t, toDisplayString } from '../localization/translations.js';
import type { DisplayText } from '../localization/translationTypes.js';
import { createDocumentStage } from './documentStage.js';
import type { DocumentStage } from './documentStage.js';
import type { DocumentRenderer, DocumentRequest } from './documentTypes.js';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import type { MarkdownConverter } from './markdownConverter.js';
import {
    createMarkupRenderer,
    headingSlug,
    htmlRenderer,
    markdownRenderer,
    NOTHING_TO_PREVIEW_TEXT,
} from './markupDocument.js';
import type { MarkupMode } from './markupDocument.js';
import { cutNote, EMPTY_TEXT, NOT_TEXT_TEXT, TEXT_PREVIEW_BYTES, textRenderer } from './textDocument.js';

// A Markdown or HTML file in the viewer's stage: Raw | Preview over it, on Preview. Preview is the file formatted
// and sanitised, Raw its text view. The libraries are the real ones, marked and DOMPurify, unless a test says so.

// A one-pixel PNG, as a picture stored in the page.
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/'
    + 'iZk9HQAAAABJRU5ErkJggg==';

function fallbackElement(text: DisplayText): HTMLElement {
    return Object.assign(document.createElement('p'), { className: 'fallback', textContent: toDisplayString(text) });
}

function rendererFor(name: string): DocumentRenderer {
    return name.endsWith('.md') ? markdownRenderer : htmlRenderer;
}

async function openAsync(
    content: BlobPart,
    name: string,
    renderer: DocumentRenderer = rendererFor(name),
): Promise<DocumentStage> {
    const loadAsync = async (): Promise<DocumentRenderer> => renderer;
    const stage = createDocumentStage({
        kind: name.endsWith('.md') ? 'markdown' : 'html',
        file: new Blob([content]),
        name,
        createFallback: fallbackElement,
        renderers: {
            text: loadAsync,
            markdown: loadAsync,
            html: loadAsync,
            pdf: loadAsync,
            tiff: loadAsync,
            word: loadAsync,
            workbook: loadAsync,
        },
    });
    document.body.append(stage.element);
    for (let turn = 0; turn < 400 && !['shown', 'failed'].includes(stage.element.dataset.state ?? ''); turn++) {
        await new Promise(resolve => setTimeout(resolve, 5));
    }

    return stage;
}

function modeButton(stage: DocumentStage, mode: MarkupMode): HTMLButtonElement | null {
    return stage.element.querySelector<HTMLButtonElement>(`.markup-modes [data-mode="${mode}"]`);
}

function pressedOf(stage: DocumentStage): Array<string | null> {
    return [...stage.element.querySelectorAll('.markup-modes .segment')]
        .map(button => button.getAttribute('aria-pressed'));
}

function pageOf(stage: DocumentStage): HTMLElement | null {
    return stage.element.querySelector<HTMLElement>('.markup-preview .word-page');
}

function noteOf(stage: DocumentStage): string | undefined {
    return stage.element.querySelector('.document-note')?.textContent ?? undefined;
}

function textsOf(elements: Iterable<Element>): string[] {
    return [...elements].map(element => element.textContent ?? '');
}

describe('the Raw | Preview switch', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('opens on Preview, and switches to Raw and back, the focus staying on the switch', async () => {
        // Arrange
        const stage = await openAsync('# Notes\n\nHello.\n', 'notes.md');
        const group = stage.element.querySelector('.markup-modes [role="group"]');
        const labels = textsOf(stage.element.querySelectorAll('.markup-modes .segment'));
        const firstPressed = pressedOf(stage);
        const preview = stage.element.querySelector('.markup-preview');
        const raw = modeButton(stage, 'raw');

        // Act
        raw?.focus();
        raw?.click();
        const rawPressed = pressedOf(stage);
        const rawShown = stage.element.querySelector('.markup-document > :last-child')?.className;
        const focused = document.activeElement;
        modeButton(stage, 'preview')?.click();

        // Assert
        expect(group?.getAttribute('aria-label')).toBe('Show as');
        expect(labels).toEqual(['Raw', 'Preview']);
        expect(firstPressed).toEqual(['false', 'true']);
        expect(preview?.getAttribute('aria-label')).toBe('Preview of notes.md');
        expect(rawPressed).toEqual(['true', 'false']);
        expect(rawShown).toBe('text-document');
        expect(focused).toBe(raw);
        expect(pressedOf(stage)).toEqual(['false', 'true']);
        expect(stage.element.querySelector('.markup-document > :last-child')).toBe(preview);
        expect(stage.element.querySelector('.text-document')).toBeNull();
    });

    it('holds for the open file only: the next file opens on Preview again', async () => {
        // Arrange
        const first = await openAsync('# One\n', 'one.md');
        modeButton(first, 'raw')?.click();
        first.dispose();
        document.body.replaceChildren();

        // Act
        const second = await openAsync('# Two\n', 'two.md');

        // Assert
        expect(pressedOf(second)).toEqual(['false', 'true']);
        expect(textsOf(second.element.querySelectorAll('.word-page h1'))).toEqual(['Two']);
    });
});

describe('the Markdown preview', () => {
    afterEach(() => {
        document.body.replaceChildren();
        delete (window as { ran?: boolean }).ran;
    });

    it('shows headings, a table, a task list, strikethrough and a code block', async () => {
        // Arrange
        const markdown = '# Packing list\n\n## Before ~~Friday~~ Saturday\n\n'
            + '| Item | Count |\n| --- | ---: |\n| Socks | 3 |\n\n'
            + '- [x] Passport\n- [ ] Tickets\n\n'
            + '```sh\necho "<done>"\n```\n';

        // Act
        const page = pageOf(await openAsync(markdown, 'trip.md'));
        const headings = [...(page?.querySelectorAll('h1, h2') ?? [])]
            .map(heading => [heading.localName, heading.textContent, heading.id]);
        const boxes = [...(page?.querySelectorAll<HTMLInputElement>('li > input.document-task-box') ?? [])]
            .map(box => [box.type, box.checked, box.disabled, box.closest('li')?.className]);
        const code = page?.querySelector('pre > code');

        // Assert
        expect(headings).toEqual([
            ['h1', 'Packing list', 'word-packing-list'],
            ['h2', 'Before Friday Saturday', 'word-before-friday-saturday'],
        ]);
        expect(page?.querySelector('h2 del')?.textContent).toBe('Friday');
        expect(textsOf(page?.querySelectorAll('thead th') ?? [])).toEqual(['Item', 'Count']);
        expect(textsOf(page?.querySelectorAll('tbody td') ?? [])).toEqual(['Socks', '3']);
        expect(page?.querySelector('tbody td:last-child')?.getAttribute('align')).toBe('right');
        expect(boxes).toEqual([
            ['checkbox', true, true, 'document-task'],
            ['checkbox', false, true, 'document-task'],
        ]);
        expect(textsOf(page?.querySelectorAll('li') ?? [])).toEqual(['Passport', 'Tickets']);
        expect(code?.textContent).toBe('echo "<done>"\n');
        expect(code?.className).toBe('language-sh');
    });

    it('cleans HTML written in the Markdown: no script, handler, style, frame or form, but its text', async () => {
        // Arrange
        // One dropped element a block: happy-dom, unlike browsers, skips the node after one DOMPurify removes.
        const markdown = 'Intro\n\n'
            + '<div onclick="window.ran = true" style="color: red">Kept <b>bold</b></div>\n\n'
            + '<script>window.ran = true</script>\n\n'
            + '<p>Before a frame<iframe src="https://example.com"></iframe></p>\n\n'
            + '<form action="https://example.com"><input name="q"><button>Go</button></form>\n\n'
            + '<style>p { color: red }</style>\n\n'
            + '<img src="https://example.com/x.png" onerror="window.ran = true">\n';

        // Act
        const page = pageOf(await openAsync(markdown, 'mixed.md'));
        const attributes = [...(page?.querySelectorAll('*') ?? [])].flatMap(element => element.getAttributeNames());

        // Assert
        expect(page?.querySelector('script, style, iframe, form, input, button, img')).toBeNull();
        expect(attributes.filter(name => name === 'style' || name.startsWith('on'))).toEqual([]);
        expect(page?.textContent).toContain('Intro');
        expect(page?.textContent).toContain('Kept bold');
        expect(page?.textContent).toContain('Before a frame');
        expect(page?.textContent).not.toContain('Go');
        expect(page?.querySelectorAll('.document-picture')).toHaveLength(1);
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('gives a repeated heading GitHub’s next id, and keeps an id written in the file', async () => {
        // Arrange
        const markdown = '## Notes\n\n## Notes\n\n## Notes 1\n\n<h2 id="own">Own</h2>\n';

        // Act
        const page = pageOf(await openAsync(markdown, 'notes.md'));
        const ids = [...(page?.querySelectorAll('h2') ?? [])].map(heading => heading.id);

        // Assert
        expect(ids).toEqual(['word-notes', 'word-notes-1', 'word-notes-1-1', 'word-own']);
    });

    it('reads the text with the converter it is given, and cleans what that gives', async () => {
        // Arrange
        const asked: string[] = [];
        const converter: MarkdownConverter = {
            convertToHtmlAsync: async markdown => {
                asked.push(markdown);

                return '<p onclick="window.ran = true">Converted</p><object data="x"></object>';
            },
        };
        const renderer = createMarkupRenderer('markdown', { markdown: converter, sanitizer: domPurifySanitizer });

        // Act
        const page = pageOf(await openAsync('line one\r\nline two', 'scripted.md', renderer));

        // Assert
        expect(asked).toEqual(['line one\nline two']);
        expect(page?.innerHTML).toBe('<p>Converted</p>');
    });
});

describe('the HTML preview', () => {
    afterEach(() => {
        document.body.replaceChildren();
        delete (window as { ran?: boolean }).ran;
    });

    it('shows a web page’s content without its scripts, styles, forms, frames or remote pictures', async () => {
        // Arrange
        const html = '<!doctype html><html><head><title>Page title</title><style>body { color: red }</style>'
            + '<link rel="stylesheet" href="https://example.com/a.css"></head>'
            + '<body><h1 id="top">Welcome</h1><p class="lead" style="color: red">Hello <em>there</em>.</p>'
            + '<ul><li>One</li></ul><table><tr><th>A</th></tr><tr><td>1</td></tr></table>'
            + '<p><img src="https://example.com/remote.png" alt="Remote"></p>'
            + `<p><img src="${TINY_PNG}" alt="Dot"></p>`
            + '<form action="https://example.com"><input name="q"><button>Search</button></form>'
            + '<p>After the form</p><iframe src="https://example.com"></iframe>'
            + '<p>After the frame</p><script>window.ran = true</script></body></html>';

        // Act
        const page = pageOf(await openAsync(html, 'page.html'));
        const attributes = [...(page?.querySelectorAll('*') ?? [])].flatMap(element => element.getAttributeNames());

        // Assert
        expect([...(page?.children ?? [])].map(element => element.localName))
            .toEqual(['h1', 'p', 'ul', 'table', 'p', 'p', 'p', 'p']);
        expect(page?.querySelector('h1')?.id).toBe('word-top');
        expect(page?.textContent).toBe('WelcomeHello there.OneA1PictureAfter the formAfter the frame');
        expect([...(page?.querySelectorAll('img') ?? [])].map(image => image.alt)).toEqual(['Dot']);
        expect(page?.querySelector('script, style, link, title, form, input, button, iframe')).toBeNull();
        expect(attributes.filter(name => name === 'style' || name.startsWith('on'))).toEqual([]);
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('says when a page has nothing to preview, and Raw still shows its source', async () => {
        // Arrange
        const html = '<div id="root"></div><script src="app.js"></script>';
        const stage = await openAsync(html, 'index.html');
        const said = stage.element.querySelector('.word-page .markup-nothing')?.textContent;

        // Act
        modeButton(stage, 'raw')?.click();

        // Assert
        expect(said).toBe(t(NOTHING_TO_PREVIEW_TEXT));
        expect(stage.element.querySelector('.text-document')?.textContent).toBe(html);
    });
});

describe('links in a preview', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('opens web links in a new tab, and leaves relative, script and file links as text', async () => {
        // Arrange
        const markdown = '[Site](https://example.com) [Plain](http://example.org/a) [Next](docs/next.md) '
            + '[Run](javascript:alert(1)) [Disk](file:///C:/notes.txt)\n';
        const html = '<a href="https://example.com/page">Web</a><a href="page2.html">Relative</a>'
            + '<a href="javascript:alert(1)">Run</a>';

        // Act
        const markdownLinks = [...(pageOf(await openAsync(markdown, 'links.md'))?.querySelectorAll('a') ?? [])];
        const htmlLinks = [...(pageOf(await openAsync(html, 'links.html'))?.querySelectorAll('a') ?? [])];
        const described = [...markdownLinks, ...htmlLinks].map(link => [
            link.textContent,
            link.getAttribute('href'),
            link.getAttribute('target'),
            link.getAttribute('rel'),
        ]);

        // Assert
        expect(described).toEqual([
            ['Site', 'https://example.com', '_blank', 'noopener noreferrer'],
            ['Plain', 'http://example.org/a', '_blank', 'noopener noreferrer'],
            ['Next', null, null, null],
            ['Run', null, null, null],
            ['Disk', null, null, null],
            ['Web', 'https://example.com/page', '_blank', 'noopener noreferrer'],
            ['Relative', null, null, null],
            ['Run', null, null, null],
        ]);
    });

    it('scrolls to a heading a link names, in Greek too, leaving the app’s address alone', async () => {
        // Arrange
        const markdown = '[Down](#details) [Κάτω](#λεπτομέρειες)\n\n## Details\n\n## Λεπτομέρειες\n';
        const stage = await openAsync(markdown, 'toc.md');
        const page = pageOf(stage);
        const scrolled: string[] = [];
        for (const heading of page?.querySelectorAll<HTMLElement>('h2') ?? []) {
            heading.scrollIntoView = () => {
                scrolled.push(heading.id);
            };
        }

        const hashBefore = location.hash;
        const clicks = [...(page?.querySelectorAll('a') ?? [])].map(() => (
            new MouseEvent('click', { bubbles: true, cancelable: true })
        ));

        // Act
        [...(page?.querySelectorAll('a') ?? [])].forEach((link, index) => link.dispatchEvent(clicks[index] as Event));

        // Assert
        expect(scrolled).toEqual(['word-details', 'word-λεπτομέρειες']);
        expect(clicks.map(click => click.defaultPrevented)).toEqual([true, true]);
        expect(location.hash).toBe(hashBefore);
    });
});

describe('Raw', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    async function textViewAsync(content: BlobPart, name: string): Promise<{ html: string; note?: DisplayText }> {
        const request: DocumentRequest = {
            file: new Blob([content]),
            name,
            signal: new AbortController().signal,
            askPasswordAsync: async () => undefined,
        };
        const view = await textRenderer.renderAsync(request);

        return { html: view.element.outerHTML, ...(view.note == null ? {} : { note: view.note }) };
    }

    it('is the text view of the file: the same text, laid out the same way', async () => {
        // Arrange
        const markdown = '# Καλημέρα\r\n\r\n<b>Shown as its source</b>\r\n- [ ] task\n';
        const stage = await openAsync(markdown, 'greeting.md');

        // Act
        modeButton(stage, 'raw')?.click();
        const raw = stage.element.querySelector('.text-document')?.outerHTML;

        // Assert
        expect(raw).toBe((await textViewAsync(markdown, 'greeting.md')).html);
        expect(stage.element.querySelector('.text-document b')).toBeNull();
        expect(noteOf(stage)).toBeUndefined();
    });

    it('shows the same first part of a long file as Preview, and both say so', async () => {
        // Arrange
        const line = 'αβγ δεζ ηθι\n';
        const content = line.repeat(Math.ceil((TEXT_PREVIEW_BYTES * 1.5) / line.length));
        const size = new Blob([content]).size;
        const stage = await openAsync(content, 'long.html');
        const previewNote = noteOf(stage);
        const previewText = pageOf(stage)?.textContent ?? '';

        // Act
        modeButton(stage, 'raw')?.click();
        // The gap between two blocks of lines stands for a line break.
        const rawText = textsOf(stage.element.querySelectorAll('.text-document-block')).join('\n');

        // Assert
        expect(previewNote).toBe(t(cutNote(TEXT_PREVIEW_BYTES, size)));
        expect(noteOf(stage)).toBe(previewNote);
        expect(rawText).toBe(previewText);
        expect(rawText.length).toBeLessThan(TEXT_PREVIEW_BYTES);
        expect(rawText).not.toContain('�');
    });

    it('refuses binary data under a Markdown name, as the text view does', async () => {
        // Arrange
        const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);

        // Act
        const stage = await openAsync(png, 'photo.md');

        // Assert
        expect(stage.element.dataset.state).toBe('failed');
        expect(stage.element.querySelector('.fallback')?.textContent).toBe(t(NOT_TEXT_TEXT));
    });

    it('says an empty file is empty, and Preview says nothing more', async () => {
        // Act
        const stage = await openAsync('', 'empty.md');

        // Assert
        expect(noteOf(stage)).toBe(t(EMPTY_TEXT));
        expect(stage.element.querySelector('.markup-nothing')).toBeNull();
    });
});

describe('headingSlug', () => {
    it('makes GitHub’s ids: lower case, no punctuation or symbols, spaces as hyphens', () => {
        // Arrange
        const headings = ['Hello, World!', 'API v2.0 (beta)', 'Καλημέρα Κόσμε', 'snake_case & co', '🚀 Launch'];

        // Act
        const slugs = headings.map(headingSlug);

        // Assert
        expect(slugs).toEqual(['hello-world', 'api-v20-beta', 'καλημέρα-κόσμε', 'snake_case--co', '-launch']);
    });
});
