// Finds English words that reach the page from TypeScript source: the string literals handed to the DOM
// (text and attribute options, textContent, toasts and dialogs) and any literal that reads like a sentence.
// The conventions test runs it over src/app, so the words the user sees come from the translation files.
// Log messages and errors stay English, so literals inside logger calls and thrown errors are left alone.

// The brand, which is the same in every language.
export const ALLOWED_TEXTS = Object.freeze(['Ether']);

const DOM_CONTEXTS = [
    /\b(text|title|message|label|confirmLabel|cancelLabel|placeholder|tooltip)\s*:\s*$/,
    /['"](aria-label|aria-valuetext|aria-description|title|placeholder|alt|data-tooltip)['"]\s*:\s*$/,
    /\.(textContent|innerText|title|placeholder|ariaLabel)\s*=\s*$/,
    /setAttribute\(\s*['"](aria-label|aria-valuetext|aria-description|title|placeholder|alt|data-tooltip)['"]\s*,\s*$/,
    /\b(toast|alertAsync|confirmAsync|chooseAsync)\(\s*$/,
];

const NOT_SHOWN_CONTEXT = /\blogger\.\w+\(|\bnew \w*Error\(|\bthrow\b|\bconsole\.\w+\(/;
// A capitalised word, then more: "Open in Maps", "Picture ({})".
const SENTENCE = /^[A-Z][A-Za-z’']*[a-z][A-Za-z’']*\s+\S/;
const HAS_LETTER = /[A-Za-z]/;
// Keys of the translation files ("settings.title") and attribute names ("data-translations-title").
const NOT_WORDS = /^([a-z]\w*(\.\w+)+|(data|aria)-[a-z-]+)$/;
// Characters after which a slash starts a regular expression rather than a division.
const REGEX_PRECEDERS = new Set([...'(,=:[!&|?{};+-*%<>~^']);

// Every string literal with its line and the code before it, comments and regular expressions skipped.
// A template literal's ${…} parts read as "{}".
export function stringLiterals(source) {
    const literals = [];
    let index = 0;
    let line = 1;
    let lastCode = '';

    const advance = count => {
        for (let step = 0; step < count; step++) {
            if (source[index] === '\n') {
                line++;
            }

            index++;
        }
    };

    const readQuoted = quote => {
        const startLine = line;
        const start = index;
        advance(1);
        let value = '';
        while (index < source.length && source[index] !== quote) {
            if (source[index] === '\\') {
                value += source[index + 1] ?? '';
                advance(2);
                continue;
            }

            if (quote === '`' && source[index] === '$' && source[index + 1] === '{') {
                let depth = 0;
                advance(1);
                do {
                    if (source[index] === '{') {
                        depth++;
                    } else if (source[index] === '}') {
                        depth--;
                    }

                    advance(1);
                } while (index < source.length && depth > 0);
                value += '{}';
                continue;
            }

            value += source[index];
            advance(1);
        }

        advance(1);
        literals.push({ value, line: startLine, before: source.slice(Math.max(0, start - 300), start) });
    };

    const readRegex = () => {
        let inClass = false;
        advance(1);
        while (index < source.length && source[index] !== '\n') {
            const char = source[index];
            if (char === '\\') {
                advance(2);
                continue;
            }

            if (char === '[') {
                inClass = true;
            } else if (char === ']') {
                inClass = false;
            } else if (char === '/' && !inClass) {
                advance(1);
                break;
            }

            advance(1);
        }
    };

    while (index < source.length) {
        const char = source[index];
        const next = source[index + 1];
        if (char === '/' && next === '/') {
            while (index < source.length && source[index] !== '\n') {
                advance(1);
            }

            continue;
        }

        if (char === '/' && next === '*') {
            const end = source.indexOf('*/', index + 2);
            advance((end < 0 ? source.length : end + 2) - index);
            continue;
        }

        if (char === '\'' || char === '"' || char === '`') {
            readQuoted(char);
            lastCode = char;
            continue;
        }

        const startsRegex = REGEX_PRECEDERS.has(lastCode) || lastCode === ''
            || /\breturn\s*$/.test(source.slice(index - 8, index));
        if (char === '/' && startsRegex) {
            readRegex();
            lastCode = '/';
            continue;
        }

        if (!/\s/.test(char)) {
            lastCode = char;
        }

        advance(1);
    }

    return literals;
}

// The code of the statement the literal sits in, up to the literal.
function statementBefore(before) {
    const cut = Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('}'));

    return before.slice(cut + 1);
}

// The English the source hands to the page: { line, text, reason } for each.
export function findEnglishText(source) {
    const findings = [];
    for (const literal of stringLiterals(source)) {
        const text = literal.value.trim();
        if (!HAS_LETTER.test(text) || NOT_WORDS.test(text) || ALLOWED_TEXTS.includes(text) || text.startsWith('<')) {
            continue;
        }

        if (NOT_SHOWN_CONTEXT.test(statementBefore(literal.before))) {
            continue;
        }

        const isDomContext = DOM_CONTEXTS.some(pattern => pattern.test(literal.before));
        if (isDomContext || SENTENCE.test(text)) {
            const reason = isDomContext ? 'handed to the page' : 'reads as a sentence';
            findings.push({ line: literal.line, text, reason });
        }
    }

    return findings;
}
