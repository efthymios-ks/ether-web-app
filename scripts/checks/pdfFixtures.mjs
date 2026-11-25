// Tiny real PDFs for the tests and the browser check: one line of Helvetica text per page, and optionally the
// standard password protection (RC4, 40-bit: the simplest every reader still opens), so the password prompt
// meets a file that really needs a password.
import { createHash } from 'node:crypto';

// The 32 bytes the PDF standard pads passwords with.
const PASSWORD_PADDING = Uint8Array.of(
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
);
const FILE_ID = Uint8Array.from({ length: 16 }, (_, index) => (index * 37 + 11) & 0xff);
// Everything allowed; the password only opens the file.
const PERMISSIONS = -4;
const KEY_LENGTH = 5;

function latin1(text) {
    return Uint8Array.from(text, character => character.charCodeAt(0) & 0xff);
}

function concat(...parts) {
    const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
    }

    return joined;
}

function md5(...parts) {
    const hash = createHash('md5');
    for (const part of parts) {
        hash.update(part);
    }

    return new Uint8Array(hash.digest());
}

function rc4(key, data) {
    const state = Uint8Array.from({ length: 256 }, (_, index) => index);
    for (let index = 0, swap = 0; index < 256; index++) {
        swap = (swap + state[index] + key[index % key.length]) & 0xff;
        [state[index], state[swap]] = [state[swap], state[index]];
    }

    const output = new Uint8Array(data.length);
    for (let position = 0, first = 0, second = 0; position < data.length; position++) {
        first = (first + 1) & 0xff;
        second = (second + state[first]) & 0xff;
        [state[first], state[second]] = [state[second], state[first]];
        output[position] = data[position] ^ state[(state[first] + state[second]) & 0xff];
    }

    return output;
}

function padPassword(password) {
    return concat(latin1(password), PASSWORD_PADDING).subarray(0, 32);
}

function hex(bytes) {
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// The owner and user entries of the Encrypt dictionary and the file's key (PDF 1.7, algorithms 2, 3 and 4).
function createEncryption(userPassword, ownerPassword) {
    const ownerKey = md5(padPassword(ownerPassword)).subarray(0, KEY_LENGTH);
    const ownerEntry = rc4(ownerKey, padPassword(userPassword));
    const permissions = new Uint8Array(new Int32Array([PERMISSIONS]).buffer);
    const key = md5(padPassword(userPassword), ownerEntry, permissions, FILE_ID).subarray(0, KEY_LENGTH);
    const userEntry = rc4(key, PASSWORD_PADDING);

    return { key, ownerEntry, userEntry };
}

// A stream's bytes under the key of its object (algorithm 1).
function encryptForObject(key, objectNumber, data) {
    const salt = Uint8Array.of(objectNumber & 0xff, (objectNumber >> 8) & 0xff, (objectNumber >> 16) & 0xff, 0, 0);

    return rc4(md5(key, salt).subarray(0, key.length + 5), data);
}

// A PDF of `pages` Letter-size pages (1 by default), each reading "Page 2 of 3". With `password`, the PDF is
// protected and opens only with it (or with `ownerPassword`, which defaults to the same).
export function buildPdf(options = {}) {
    const pageCount = options.pages ?? 1;
    const encryption = options.password == null
        ? undefined
        : createEncryption(options.password, options.ownerPassword ?? options.password);
    const objects = [];
    const addObject = body => objects.push(body) - 1;
    const text = dictionary => latin1(dictionary);
    const stream = (objectNumber, content) => {
        const plain = latin1(content);
        const data = encryption == null ? plain : encryptForObject(encryption.key, objectNumber, plain);

        return concat(text(`<< /Length ${data.length} >>\nstream\n`), data, text('\nendstream'));
    };

    // Objects 1, 2 and 3: the catalog, the page tree and the font; then a page and its content for each page.
    const firstPageObject = 4;
    const kids = Array.from({ length: pageCount }, (_, index) => `${firstPageObject + index * 2} 0 R`).join(' ');
    addObject(text('<< /Type /Catalog /Pages 2 0 R >>'));
    addObject(text(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`));
    addObject(text('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'));
    for (let page = 1; page <= pageCount; page++) {
        const contentObject = firstPageObject + (page - 1) * 2 + 1;
        addObject(text('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] '
            + `/Contents ${contentObject} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`));
        addObject(stream(contentObject, `BT /F1 36 Tf 72 700 Td (Page ${page} of ${pageCount}) Tj ET`));
    }

    let encryptObject;
    if (encryption != null) {
        encryptObject = addObject(text(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P ${PERMISSIONS} `
            + `/O <${hex(encryption.ownerEntry)}> /U <${hex(encryption.userEntry)}> >>`)) + 1;
    }

    const chunks = [latin1('%PDF-1.4\n')];
    const offsets = [];
    let length = chunks[0].length;
    objects.forEach((body, index) => {
        offsets.push(length);
        const chunk = concat(text(`${index + 1} 0 obj\n`), body, text('\nendobj\n'));
        chunks.push(chunk);
        length += chunk.length;
    });

    const crossReference = [
        `xref\n0 ${objects.length + 1}\n`,
        '0000000000 65535 f \n',
        ...offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`),
    ].join('');
    const identity = `/ID [<${hex(FILE_ID)}> <${hex(FILE_ID)}>]`;
    const encrypt = encryptObject == null ? '' : ` /Encrypt ${encryptObject} 0 R ${identity}`;
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${length}\n%%EOF\n`;

    return concat(...chunks, latin1(crossReference), latin1(trailer));
}
