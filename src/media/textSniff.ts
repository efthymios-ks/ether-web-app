import { byteOrderMarkOf, isUtf8, withoutCutCharacter } from './textEncoding.js';

// Whether a file reads as text, from its first bytes. A file of an unknown type opens as text only on the strict
// answer: UTF-16 behind a byte order mark, or bytes that are all valid UTF-8, with no NUL among them.
// A file whose name or type already says text is held to less, so text in an older Windows code page opens too:
// it only may not hold NUL bytes, which no text has outside UTF-16.

export const TEXT_SNIFF_BYTES = 8 * 1024;

const NUL = 0;

function isUtf16(bytes: Uint8Array): boolean {
    const mark = byteOrderMarkOf(bytes);

    return mark != null && mark.encoding !== 'utf-8';
}

// The strict answer, for a file of an unknown type. `isCut` says the sample is only the start of the file, so its
// last character may be cut in two. An empty file has no text to show.
export function looksLikeText(sample: Uint8Array, isCut = false): boolean {
    if (sample.length === 0) {
        return false;
    }

    if (isUtf16(sample)) {
        return true;
    }

    return !sample.includes(NUL) && isUtf8(isCut ? withoutCutCharacter(sample) : sample);
}

// The lenient answer, for a file whose name or type says text: anything but binary data.
export function mayBeText(bytes: Uint8Array): boolean {
    return isUtf16(bytes) || !bytes.includes(NUL);
}

export async function looksLikeTextFileAsync(file: Blob): Promise<boolean> {
    const sample = new Uint8Array(await file.slice(0, TEXT_SNIFF_BYTES).arrayBuffer());

    return looksLikeText(sample, file.size > sample.length);
}
