// Reads a text file's bytes as text: UTF-8 or UTF-16 behind a byte order mark, UTF-8 when every byte reads as
// UTF-8, else the Windows code page its bytes read best in: Greek (1253) or Western (1252), as older Windows
// programs and many subtitle files use.

export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1253' | 'windows-1252';

export interface DecodedText {
    readonly text: string;
    readonly encoding: TextEncoding;
}

export interface DecodeOptions {
    // The bytes are only the start of the file, so they may end in the middle of a character.
    readonly isCut?: boolean;
    // The code page a tie goes to; by default the one of the browser's languages.
    readonly preferred?: LegacyCodePage;
}

export type LegacyCodePage = 1253 | 1252;

const GREEK_CODE_PAGE: LegacyCodePage = 1253;
const WESTERN_CODE_PAGE: LegacyCodePage = 1252;

const BYTE_ORDER_MARKS: ReadonlyArray<{ readonly bytes: readonly number[]; readonly encoding: TextEncoding }> = [
    { bytes: [0xef, 0xbb, 0xbf], encoding: 'utf-8' },
    { bytes: [0xff, 0xfe], encoding: 'utf-16le' },
    { bytes: [0xfe, 0xff], encoding: 'utf-16be' },
];

// How much a word read in a code page counts for or against it, per character outside ASCII.
const PLAUSIBLE_WORD_WEIGHT = 1;
const IMPLAUSIBLE_WORD_WEIGHT = -2;
// A byte the code page leaves undefined, or reads as a control character, all but rules it out.
const UNDEFINED_BYTE_WEIGHT = -4;
// The start of a large file is enough to tell the code pages apart.
const SCORED_BYTES = 256 * 1024;
// Western European words hold a few accented letters among plain ones, never a run of three.
const LATIN_ACCENTED_RUN = /[^\u0000-\u007f]{3,}/u;
// Greek writes the final sigma only at the end of a word.
const GREEK_FINAL_SIGMA_INSIDE = /ς\p{L}/u;

export interface ByteOrderMark {
    readonly encoding: TextEncoding;
    readonly length: number;
}

export function byteOrderMarkOf(bytes: Uint8Array): ByteOrderMark | undefined {
    const mark = BYTE_ORDER_MARKS.find(candidate => candidate.bytes.every((byte, index) => bytes[index] === byte));

    return mark == null ? undefined : { encoding: mark.encoding, length: mark.bytes.length };
}

// The bytes without a last character that the end of a cut sample splits in two.
export function withoutCutCharacter(bytes: Uint8Array): Uint8Array {
    for (let back = 1; back <= Math.min(3, bytes.length); back++) {
        const byte = bytes[bytes.length - back] ?? 0;
        if ((byte & 0xc0) === 0x80) {
            continue;
        }

        const sequenceLength = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;

        return sequenceLength > back ? bytes.subarray(0, bytes.length - back) : bytes;
    }

    return bytes;
}

export function isUtf8(bytes: Uint8Array): boolean {
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);

        return true;
    } catch {
        return false;
    }
}

// Greek for a browser set to Greek, Western otherwise.
export function preferredCodePage(
    languages: readonly string[] = globalThis.navigator?.languages ?? [],
): LegacyCodePage {
    return languages.some(language => language.toLowerCase().startsWith('el')) ? GREEK_CODE_PAGE : WESTERN_CODE_PAGE;
}

// The text of a file's bytes and the encoding it was read in, without the byte order mark.
export function decodeTextBytes(bytes: Uint8Array, options: DecodeOptions = {}): DecodedText {
    const mark = byteOrderMarkOf(bytes);
    if (mark != null) {
        const body = bytes.subarray(mark.length);
        const isUtf16 = mark.encoding !== 'utf-8';
        // A cut UTF-16 sample may end on half a code unit.
        const whole = isUtf16 && options.isCut === true ? body.subarray(0, body.length - (body.length % 2)) : body;

        return { text: new TextDecoder(mark.encoding).decode(whole), encoding: mark.encoding };
    }

    const complete = options.isCut === true ? withoutCutCharacter(bytes) : bytes;
    if (isUtf8(complete)) {
        return { text: new TextDecoder('utf-8').decode(complete), encoding: 'utf-8' };
    }

    const encoding: TextEncoding = `windows-${bestCodePage(bytes, options.preferred ?? preferredCodePage())}`;

    return { text: new TextDecoder(encoding).decode(bytes), encoding };
}

// The code page the bytes outside ASCII read best in; a tie goes to the preferred one.
function bestCodePage(bytes: Uint8Array, preferred: LegacyCodePage): LegacyCodePage {
    const other = preferred === GREEK_CODE_PAGE ? WESTERN_CODE_PAGE : GREEK_CODE_PAGE;

    return scoreCodePage(bytes, other) > scoreCodePage(bytes, preferred) ? other : preferred;
}

// The character of each byte in a code page, null where it defines none or gives a control character.
const characterTables = new Map<number, ReadonlyArray<string | null>>();

function charactersOf(codePage: number): ReadonlyArray<string | null> {
    const known = characterTables.get(codePage);
    if (known != null) {
        return known;
    }

    const decoder = new TextDecoder(`windows-${codePage}`);
    const table = Array.from({ length: 256 }, (_, byte) => {
        const character = decoder.decode(Uint8Array.of(byte));
        const code = character.charCodeAt(0);
        const isUndefined = byte >= 0x80 && (code === 0xfffd || (code >= 0x80 && code <= 0x9f));

        return isUndefined ? null : character;
    });
    characterTables.set(codePage, table);

    return table;
}

// How well the bytes outside ASCII read in a code page: words in one script and in one of the usual letter
// cases count for it; words that mix scripts or cases, or Latin words crowded with accented letters, against it.
function scoreCodePage(bytes: Uint8Array, codePage: number): number {
    const table = charactersOf(codePage);
    let score = 0;
    let word = '';

    const endWord = (): void => {
        score += scoreWord(word);
        word = '';
    };

    for (const byte of bytes.subarray(0, SCORED_BYTES)) {
        const character = table[byte];
        if (character == null) {
            score += UNDEFINED_BYTE_WEIGHT;
            endWord();
            continue;
        }

        if (/\p{L}/u.test(character)) {
            word += character;
            continue;
        }

        endWord();
    }

    endWord();

    return score;
}

function scoreWord(word: string): number {
    const outsideAscii = [...word].filter(character => character.charCodeAt(0) >= 0x80).length;
    if (outsideAscii === 0) {
        return 0;
    }

    return (isPlausibleWord(word) ? PLAUSIBLE_WORD_WEIGHT : IMPLAUSIBLE_WORD_WEIGHT) * outsideAscii;
}

function isPlausibleWord(word: string): boolean {
    const scripts = new Set([...word].map(scriptOf));
    if (scripts.size > 1 || !hasUsualCase(word)) {
        return false;
    }

    if (scripts.has('greek')) {
        return !GREEK_FINAL_SIGMA_INSIDE.test(word);
    }

    return !LATIN_ACCENTED_RUN.test(word);
}

function scriptOf(character: string): 'greek' | 'latin' | 'other' {
    if (/\p{Script=Greek}/u.test(character)) {
        return 'greek';
    }

    return /\p{Script=Latin}/u.test(character) ? 'latin' : 'other';
}

// All lower case, all upper case, or a capital and then lower case.
function hasUsualCase(word: string): boolean {
    const rest = word.slice(1);

    return word === word.toLowerCase() || word === word.toUpperCase() || rest === rest.toLowerCase();
}
