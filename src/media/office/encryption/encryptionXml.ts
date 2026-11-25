// A small reader of the XML that describes Agile encryption ([MS-OFFCRYPTO] 2.3.4.10): its elements, their
// attributes and how they nest. Text, comments, processing instructions and declarations are skipped; the
// description holds everything it says in attributes. It runs where there is no DOMParser, as in tests under Node.

export interface XmlElement {
    // The name as written, with its prefix, such as "p:encryptedKey".
    readonly name: string;
    // The name without its prefix, such as "encryptedKey".
    readonly localName: string;
    // Attribute values by their name as written, entities decoded.
    readonly attributes: ReadonlyMap<string, string>;
    readonly children: readonly XmlElement[];
}

interface OpenElement {
    readonly name: string;
    readonly localName: string;
    readonly attributes: ReadonlyMap<string, string>;
    readonly children: XmlElement[];
}

const NAME = '[A-Za-z_][\\w.:-]*';
const START_TAG = new RegExp(`<(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`, 'y');
const ATTRIBUTE = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, 'g');
const END_TAG = new RegExp(`</(${NAME})\\s*>`, 'y');

// What a markup construct that holds no element runs to, by how it starts.
const SKIPPED: readonly (readonly [start: string, end: string])[] = Object.freeze([
    ['<?', '?>'],
    ['<!--', '-->'],
    ['<![CDATA[', ']]>'],
    ['<!', '>'],
]);

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
    ['lt', '<'],
    ['gt', '>'],
    ['amp', '&'],
    ['quot', '"'],
    ['apos', '\''],
]);

// The five named entities and character references; an entity it doesn't know stays as written.
export function decodeXmlEntities(value: string): string {
    return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => {
        if (body.startsWith('#')) {
            const isHex = body[1] === 'x' || body[1] === 'X';
            const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);

            return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        }

        return NAMED_ENTITIES.get(body) ?? entity;
    });
}

function localNameOf(name: string): string {
    return name.slice(name.indexOf(':') + 1);
}

function readAttributes(text: string): Map<string, string> {
    const attributes = new Map<string, string>();
    for (const match of text.matchAll(ATTRIBUTE)) {
        const name = match[1] ?? '';
        if (!attributes.has(name)) {
            attributes.set(name, decodeXmlEntities(match[2] ?? match[3] ?? ''));
        }
    }

    return attributes;
}

// The root element of the text, or undefined when the text isn't well-formed enough to tell how its elements nest:
// a tag that doesn't parse, an end tag that closes another element, an element left open, or a second root.
export function readXmlElements(text: string): XmlElement | undefined {
    const open: OpenElement[] = [];
    let root: XmlElement | undefined;
    let position = 0;
    // An element is finished once it closes, and goes to its parent, or becomes the root.
    const close = (element: OpenElement): boolean => {
        const parent = open.at(-1);
        if (parent != null) {
            parent.children.push(element);

            return true;
        }

        if (root != null) {
            return false;
        }

        root = element;

        return true;
    };

    for (;;) {
        position = text.indexOf('<', position);
        if (position < 0) {
            break;
        }

        const skipped = SKIPPED.find(([start]) => text.startsWith(start, position));
        if (skipped != null) {
            const end = text.indexOf(skipped[1], position + skipped[0].length);
            if (end < 0) {
                return undefined;
            }

            position = end + skipped[1].length;
            continue;
        }

        END_TAG.lastIndex = position;
        const endTag = END_TAG.exec(text);
        if (endTag != null) {
            const element = open.pop();
            if (element == null || element.name !== endTag[1] || !close(element)) {
                return undefined;
            }

            position = END_TAG.lastIndex;
            continue;
        }

        START_TAG.lastIndex = position;
        const startTag = START_TAG.exec(text);
        if (startTag == null) {
            return undefined;
        }

        const name = startTag[1] ?? '';
        const element: OpenElement = {
            name,
            localName: localNameOf(name),
            attributes: readAttributes(startTag[2] ?? ''),
            children: [],
        };
        position = START_TAG.lastIndex;
        if (startTag[3] === '/') {
            if (!close(element)) {
                return undefined;
            }
        } else {
            open.push(element);
        }
    }

    return open.length === 0 ? root : undefined;
}

// The first child element of that local name, whatever its prefix.
export function childElement(element: XmlElement, localName: string): XmlElement | undefined {
    return element.children.find(child => child.localName === localName);
}
