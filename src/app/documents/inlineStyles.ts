// A page's own styles, taken out of its HTML before anything parses it. The app's Content Security Policy
// (style-src 'self') reports a style attribute as blocked the moment a parser makes one, and a <style> element once
// it joins a document, even a document of no window's, as a sanitiser's is. Neither would apply anyway; taking them
// out first keeps the policy's reports for what matters. The markup is read as the HTML tokenizer reads it, enough
// to know a tag from text: text, comments and attribute values stay as they are.

// Elements whose content is text up to their end tag, never markup.
const TEXT_ELEMENTS: readonly string[] = Object.freeze([
    'script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript',
]);

const END_TAGS: ReadonlyMap<string, RegExp> = new Map(TEXT_ELEMENTS.map(name => [
    name,
    new RegExp(`</${name}[\\t\\n\\f\\r />]`, 'gi'),
]));

const SPACE = /[\t\n\f\r ]/;
const LETTER = /[a-z]/i;

interface Tag {
    readonly name: string;
    // Where the tag ends, after its >.
    readonly end: number;
    // The tag as written, without its style attributes.
    readonly markup: string;
}

function isSpace(char: string | undefined): boolean {
    return char != null && SPACE.test(char);
}

function isNameEnd(char: string | undefined): boolean {
    return char == null || isSpace(char) || char === '/' || char === '>';
}

// Where the value of the attribute whose name ends at `index` ends; `index` itself when it has none.
function valueEndOf(html: string, index: number): number {
    let look = index;
    while (isSpace(html[look])) {
        look++;
    }

    if (html[look] !== '=') {
        return index;
    }

    look++;
    while (isSpace(html[look])) {
        look++;
    }

    const quote = html[look];
    if (quote === '"' || quote === '\'') {
        const close = html.indexOf(quote, look + 1);

        return close < 0 ? html.length : close + 1;
    }

    while (look < html.length && !isSpace(html[look]) && html[look] !== '>') {
        look++;
    }

    return look;
}

// The start or end tag at `start`, which is a < followed by its name, or by / and its name.
function readTag(html: string, start: number): Tag {
    let index = start + (html[start + 1] === '/' ? 2 : 1);
    const nameStart = index;
    while (!isNameEnd(html[index])) {
        index++;
    }

    const name = html.slice(nameStart, index).toLowerCase();
    let markup = html.slice(start, index);
    while (index < html.length) {
        const gapStart = index;
        while (isSpace(html[index]) || html[index] === '/') {
            index++;
        }

        if (index >= html.length || html[index] === '>') {
            index = Math.min(index + 1, html.length);
            markup += html.slice(gapStart, index);

            return { name, end: index, markup };
        }

        // An attribute's name may start with =, and runs to a space, a /, a > or an =.
        const attributeStart = index;
        index++;
        while (!isNameEnd(html[index]) && html[index] !== '=') {
            index++;
        }

        const isStyle = html.slice(attributeStart, index).toLowerCase() === 'style';
        index = valueEndOf(html, index);
        markup += html.slice(gapStart, isStyle ? attributeStart : index);
    }

    return { name, end: index, markup };
}

// Where a comment, a doctype or another <! or <? construct that starts at `start` ends.
function commentEndOf(html: string, start: number): number {
    if (!html.startsWith('<!--', start)) {
        const close = html.indexOf('>', start + 2);

        return close < 0 ? html.length : close + 1;
    }

    for (const abrupt of ['<!-->', '<!--->']) {
        if (html.startsWith(abrupt, start)) {
            return start + abrupt.length;
        }
    }

    const ends = ['-->', '--!>']
        .map(end => [html.indexOf(end, start + 4), end.length] as const)
        .filter(([index]) => index >= 0)
        .map(([index, length]) => index + length);

    return ends.length === 0 ? html.length : Math.min(...ends);
}

// Where the end tag of the text element `name` whose content starts at `from` starts; the end of the HTML when it
// has none.
function textEndOf(html: string, from: number, name: string): number {
    const pattern = END_TAGS.get(name);
    if (pattern == null) {
        return from;
    }

    pattern.lastIndex = from;
    const match = pattern.exec(html);

    return match == null ? html.length : match.index;
}

// The HTML without its style attributes and <style> elements.
export function removeInlineStyles(html: string): string {
    const parts: string[] = [];
    let index = 0;
    while (index < html.length) {
        const open = html.indexOf('<', index);
        if (open < 0) {
            parts.push(html.slice(index));

            break;
        }

        parts.push(html.slice(index, open));
        const next = html[open + 1] ?? '';
        const isTag = LETTER.test(next) || (next === '/' && LETTER.test(html[open + 2] ?? ''));
        if (!isTag) {
            const end = next === '!' || next === '?' ? commentEndOf(html, open) : open + 1;
            parts.push(html.slice(open, end));
            index = end;
            continue;
        }

        const tag = readTag(html, open);
        index = tag.end;
        // Everything after a <plaintext> tag is text.
        if (next !== '/' && tag.name === 'plaintext') {
            parts.push(tag.markup, html.slice(index));

            break;
        }

        if (next === '/' || !TEXT_ELEMENTS.includes(tag.name)) {
            parts.push(tag.markup);
            continue;
        }

        // A text element's content goes as it is, and a <style> element goes whole, its end tag too.
        const textEnd = textEndOf(html, index, tag.name);
        if (tag.name === 'style') {
            index = textEnd >= html.length ? textEnd : readTag(html, textEnd).end;
            continue;
        }

        parts.push(tag.markup, html.slice(index, textEnd));
        index = textEnd;
    }

    return parts.join('');
}
