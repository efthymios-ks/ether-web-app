import { describe, expect, it } from 'vitest';
import { buildCompoundFile } from '../../media/office/testing/compoundFixtures.js';
import { buildDocFile, buildWord6File } from '../../media/office/testing/docFixtures.js';
import { buildDocxAsync, buildTinyDocxAsync, paragraphXml } from '../../media/office/testing/docxFixtures.js';
import {
    buildAgileEncryptedAsync,
    buildTinyWorkbook,
    encryptDocFile,
} from '../../media/office/testing/encryptionFixtures.js';
import { t, toDisplayString } from '../localization/translations.js';
import type { DisplayText, Translation } from '../localization/translationTypes.js';
import { createDocumentStage } from './documentStage.js';
import type { DocumentStage } from './documentStage.js';
import type { DocumentRenderer } from './documentTypes.js';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import type { HtmlSanitizer } from './htmlSanitizer.js';
import {
    NOT_WORD_TEXT,
    RTF_NOTE,
    WORD_EMPTY_FILE_TEXT,
    WORD_OLD_FORMAT_TEXT,
    WORD_UNREADABLE_TEXT,
    WORD_XML_TEXT,
    WORD6_NOTE,
} from './wordContent.js';
import { createWordRenderer, MAX_WORD_BYTES, wordRenderer } from './wordDocument.js';

// A Word document in the viewer's stage: a DOCX through mammoth, a Word 97–2003 file through Ether's reader, files
// with a Word name that hold something else, and the password prompt of a locked document. The libraries are the
// real ones, reading small documents built in the tests.

const LINK_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

function fallbackElement(text: DisplayText): HTMLElement {
    return Object.assign(document.createElement('p'), { className: 'fallback', textContent: toDisplayString(text) });
}

function openStage(bytes: Uint8Array, name: string, renderer: DocumentRenderer = wordRenderer): DocumentStage {
    const loadAsync = async (): Promise<DocumentRenderer> => renderer;
    const stage = createDocumentStage({
        kind: 'word',
        file: new Blob([Uint8Array.from(bytes)]),
        name,
        createFallback: text => fallbackElement(text),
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

    return stage;
}

async function waitForAsync(isReady: () => boolean): Promise<void> {
    for (let turn = 0; turn < 400 && !isReady(); turn++) {
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

async function openedAsync(stage: DocumentStage): Promise<void> {
    await waitForAsync(() => ['shown', 'failed', 'password', 'closed'].includes(stage.element.dataset.state ?? ''));
}

function submitPassword(stage: DocumentStage, password: string): void {
    const input = stage.element.querySelector<HTMLInputElement>('.password-prompt-input');
    if (input != null) {
        input.value = password;
    }

    stage.element.querySelector<HTMLFormElement>('.password-prompt')?.requestSubmit();
}

function paragraphs(stage: DocumentStage): string[] {
    return [...stage.element.querySelectorAll('.word-page p')].map(paragraph => paragraph.textContent ?? '');
}

async function shownAsync(bytes: Uint8Array, name: string): Promise<{ texts: string[]; note?: string }> {
    const stage = openStage(bytes, name);
    await openedAsync(stage);
    const texts = paragraphs(stage);
    const note = stage.element.querySelector('.document-note')?.textContent ?? undefined;
    stage.dispose();

    return note == null ? { texts } : { texts, note };
}

async function failureAsync(bytes: Uint8Array, name: string): Promise<string | null | undefined> {
    const stage = openStage(bytes, name);
    await openedAsync(stage);
    const text = stage.element.querySelector('.fallback')?.textContent;
    stage.dispose();

    return text;
}

describe('wordRenderer', () => {
    it('shows a DOCX on a page, with its headings and paragraphs', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Minutes</w:t></w:r></w:p>'
                + paragraphXml('Everyone came.'),
        });

        // Act
        const stage = openStage(docx, 'minutes.docx');
        await openedAsync(stage);
        const heading = stage.element.querySelector('.word-document .word-page h1')?.textContent;
        const label = stage.element.querySelector('.word-document')?.getAttribute('aria-label');
        const texts = paragraphs(stage);
        stage.dispose();

        // Assert
        expect(heading).toBe('Minutes');
        expect(texts).toEqual(['Everyone came.']);
        expect(label).toBe('Text of minutes.docx');
    });

    it('never runs what a DOCX holds: a script link is plain text, and markup in its text shows as text', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:hyperlink r:id="rId7"><w:r><w:t>Run</w:t></w:r></w:hyperlink></w:p>'
                + paragraphXml('&lt;img src=x onerror="window.ran = true"&gt;'),
            relationships: `<Relationship Id="rId7" Type="${LINK_RELATIONSHIP}" `
                + 'Target="javascript:window.ran=true" TargetMode="External"/>',
        });

        // Act
        const stage = openStage(docx, 'trap.docx');
        await openedAsync(stage);
        const link = stage.element.querySelector('.word-page a');
        const hasImage = stage.element.querySelector('.word-page img') != null;
        const texts = paragraphs(stage);
        stage.dispose();

        // Assert
        expect(link?.hasAttribute('href')).toBe(false);
        expect(hasImage).toBe(false);
        expect(texts[1]).toBe('<img src=x onerror="window.ran = true">');
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });

    it('follows a link within the document inside the view, leaving the app’s address alone', async () => {
        // Arrange
        const docx = await buildDocxAsync({
            body: '<w:p><w:hyperlink w:anchor="Later"><w:r><w:t>Go</w:t></w:r></w:hyperlink></w:p>'
                + '<w:p><w:bookmarkStart w:id="0" w:name="Later"/><w:r><w:t>Here</w:t></w:r>'
                + '<w:bookmarkEnd w:id="0"/></w:p>',
        });
        const stage = openStage(docx, 'links.docx');
        await openedAsync(stage);
        const link = stage.element.querySelector<HTMLAnchorElement>('.word-page a[href^="#"]');
        const target = stage.element.querySelector<HTMLElement>('.word-page [id="word-Later"]');
        let scrolled = false;
        if (target != null) {
            target.scrollIntoView = () => {
                scrolled = true;
            };
        }

        const hashBefore = location.hash;

        // Act
        const click = new MouseEvent('click', { bubbles: true, cancelable: true });
        link?.dispatchEvent(click);
        stage.dispose();

        // Assert
        expect(link?.getAttribute('href')).toBe('#word-Later');
        expect(click.defaultPrevented).toBe(true);
        expect(scrolled).toBe(true);
        expect(location.hash).toBe(hashBefore);
    });

    it('shows a Word 97–2003 document read by Ether’s own reader', async () => {
        // Arrange
        const doc = buildDocFile({ pieces: [{ text: 'First line\rSecond line\r', compressed: true }] });

        // Act
        const shown = await shownAsync(doc, 'letter.doc');

        // Assert
        expect(shown).toEqual({ texts: ['First line', 'Second line'] });
    });

    it('says a Word 6.0 or 95 document shows without its styles, lists or pictures', async () => {
        // Arrange
        const doc = buildWord6File({ text: 'Old text\r' });

        // Act
        const shown = await shownAsync(doc, 'old.doc');

        // Assert
        expect(shown).toEqual({ texts: ['Old text'], note: t(WORD6_NOTE) });
    });

    it('opens a DOCX locked with Agile encryption after a wrong password and then the right one', async () => {
        // Arrange
        const plain = await buildTinyDocxAsync('Hidden');
        const stage = openStage(await buildAgileEncryptedAsync({ password: 'secret', plain }), 'locked.docx');
        await openedAsync(stage);

        // Act
        submitPassword(stage, 'wrong');
        await waitForAsync(() => stage.element.querySelector('[data-reason="incorrect"]') != null);
        const retry = stage.element.querySelector('.password-prompt-message')?.textContent;
        submitPassword(stage, 'secret');
        await waitForAsync(() => stage.element.dataset.state === 'shown');
        const texts = paragraphs(stage);
        stage.dispose();

        // Assert
        expect(retry).toBe('That password is incorrect. Try again.');
        expect(texts).toEqual(['Hidden']);
    });

    it('stays closed after Cancel, with a way back to the password', async () => {
        // Arrange
        const plain = await buildTinyDocxAsync('Hidden');
        const stage = openStage(await buildAgileEncryptedAsync({ password: 'secret', plain }), 'locked.docx');
        await openedAsync(stage);

        // Act
        stage.element.querySelector<HTMLButtonElement>('[data-action="password-cancel"]')?.click();
        await waitForAsync(() => stage.element.dataset.state === 'closed');
        const text = stage.element.textContent;
        stage.element.querySelector<HTMLButtonElement>('[data-action="password-retry"]')?.click();
        await waitForAsync(() => stage.element.dataset.state === 'password');
        const askedAgain = stage.element.dataset.state;
        stage.dispose();

        // Assert
        expect(text).toContain('It stays closed until its password is entered.');
        expect(askedAgain).toBe('password');
    });

    it('opens a Word 97–2003 document locked with RC4 and with RC4 CryptoAPI', async () => {
        // Arrange
        const plain = buildDocFile({ pieces: [{ text: 'Locked letter\r', compressed: true }], tableReserved: 256 });
        const stages = [
            openStage(encryptDocFile(plain, 'secret', 'rc4'), 'rc4.doc'),
            openStage(encryptDocFile(plain, 'secret', 'cryptoapi'), 'cryptoapi.doc'),
        ];
        await Promise.all(stages.map(openedAsync));

        // Act
        const asked = stages.map(stage => stage.element.dataset.state);
        stages.forEach(stage => submitPassword(stage, 'secret'));
        await Promise.all(stages.map(stage => waitForAsync(() => stage.element.dataset.state === 'shown')));
        const texts = stages.map(paragraphs);
        stages.forEach(stage => stage.dispose());

        // Assert
        expect(asked).toEqual(['password', 'password']);
        expect(texts).toEqual([['Locked letter'], ['Locked letter']]);
    });

    it('says plainly when a document’s encryption can’t be opened here', async () => {
        // Arrange
        const rightsManaged = buildCompoundFile({ '\u0009DRMContent': Uint8Array.of(2) });
        // The 1Table stream, encrypted, and obfuscated with XOR.
        const flags = 0x0200 | 0x0100 | 0x8000;
        const obfuscated = buildDocFile({ pieces: [{ text: 'x\r', compressed: true }], flags });

        // Act
        const texts = [await failureAsync(rightsManaged, 'managed.docx'), await failureAsync(obfuscated, 'old.doc')];

        // Assert
        expect(texts).toEqual([
            'This document’s encryption isn’t supported. '
                + 'It is protected with Information Rights Management, which only Office can open.',
            'This document’s encryption isn’t supported. '
                + 'It is protected with the XOR obfuscation of older Word versions, which can’t be opened here.',
        ]);
    });

    it('shows the text of a .doc that holds RTF, a web page or plain text', async () => {
        // Arrange
        const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

        // Act
        const rtf = await shownAsync(encode('{\\rtf1\\ansi Hello {\\b world}\\par Next}'), 'rich.doc');
        const page = '<!doctype html><p onclick="x()">Web page</p><script>x()</script>';
        const web = await shownAsync(encode(page), 'web.doc');
        const text = await shownAsync(encode('Line one\nLine two'), 'plain.doc');

        // Assert
        expect(rtf).toEqual({ texts: ['Hello world', 'Next'], note: t(RTF_NOTE) });
        expect(web).toEqual({ texts: ['Web page'] });
        expect(text).toEqual({ texts: ['Line one', 'Line two'] });
    });

    it('says why a file with a Word name can’t be shown', async () => {
        // Arrange
        const xls = buildTinyWorkbook([['x']], 'biff8');
        const cases: readonly (readonly [Uint8Array, Translation])[] = [
            [new Uint8Array(), WORD_EMPTY_FILE_TEXT],
            [Uint8Array.from([0x00, 0x01, 0x02, 0x03, 0x04, 0xff]), WORD_UNREADABLE_TEXT],
            [(await buildTinyDocxAsync('Cut')).slice(0, 50), WORD_UNREADABLE_TEXT],
            [Uint8Array.from([0x9b, 0xa5, 0x21, 0x00, ...new Array<number>(60).fill(0)]), WORD_OLD_FORMAT_TEXT],
            [new TextEncoder().encode('<?xml version="1.0"?><w:wordDocument/>'), WORD_XML_TEXT],
            [xls, NOT_WORD_TEXT],
        ];

        // Act
        const texts = await Promise.all(cases.map(([bytes], index) => failureAsync(bytes, `case${index}.doc`)));

        // Assert
        expect(texts).toEqual(cases.map(([, text]) => t(text)));
    });

    it('says when a document has no text', async () => {
        // Arrange
        const docx = await buildDocxAsync({ body: '' });

        // Act
        const shown = await shownAsync(docx, 'blank.docx');

        // Assert
        expect(shown.note).toBe(t(WORD_EMPTY_FILE_TEXT));
    });

    it('refuses a document larger than this device opens', () => {
        // Act & Assert
        expect(wordRenderer.maxBytes).toBe(MAX_WORD_BYTES);
        expect(MAX_WORD_BYTES).toBe(50 * 1024 * 1024);
    });
});

describe('createWordRenderer', () => {
    it('reads a DOCX with the converter it is given and cleans the result with its sanitiser', async () => {
        // Arrange
        const sanitized: string[] = [];
        const sanitizer: HtmlSanitizer = {
            sanitize: (html, policy) => {
                sanitized.push(html);

                return domPurifySanitizer.sanitize(html, policy);
            },
        };
        const renderer = createWordRenderer({
            docx: { convertToHtmlAsync: async () => '<p>From the converter</p><script>window.ran = true</script>' },
            sanitizer,
        });
        const stage = openStage(await buildTinyDocxAsync('Not shown'), 'report.docx', renderer);

        // Act
        await openedAsync(stage);
        const texts = paragraphs(stage);
        stage.dispose();

        // Assert
        expect(texts).toEqual(['From the converter']);
        expect(sanitized).toEqual(['<p>From the converter</p><script>window.ran = true</script>']);
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });
});
