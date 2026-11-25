import type { Marked } from 'marked';
import type { MarkdownConverter } from './markdownConverter.js';

// MarkdownConverter on marked, the only module that imports it. Marked loads in a chunk of its own the first time a
// Markdown file's preview shows.

// Marked's own box is a disabled <input>, which the sanitiser drops with forms.
function taskBox(isDone: boolean): string {
    return isDone
        ? '<span class="document-task-box document-task-done"></span>'
        : '<span class="document-task-box"></span>';
}

async function createMarkedAsync(): Promise<Marked> {
    const { Marked: MarkedParser } = await import('marked');

    return new MarkedParser({
        gfm: true,
        breaks: false,
        renderer: { checkbox: ({ checked }) => taskBox(checked) },
    });
}

let markedPromise: Promise<Marked> | undefined;

// A failed load is tried again on the next open.
async function loadMarkedAsync(): Promise<Marked> {
    markedPromise ??= createMarkedAsync();
    try {
        return await markedPromise;
    } catch (error) {
        markedPromise = undefined;

        throw error;
    }
}

export const markedMarkdownConverter: MarkdownConverter = Object.freeze({
    convertToHtmlAsync: async (markdown: string) => (await loadMarkedAsync()).parse(markdown, { async: false }),
});
