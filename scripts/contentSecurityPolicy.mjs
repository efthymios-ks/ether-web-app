// PW-04, SP-04: the page's Content Security Policy. GitHub Pages can't send headers, so build.mjs writes it into
// index.html as a meta tag. 'unsafe-inline' styles are not needed: the app sets styles through the CSSOM only.
// connect-src names each nearby relay from src/discovery/relays.json, never a blanket wss: — Ether's own relays
// twice, as wss:// for the relay and https:// for its status check, and the public relays as wss://.
// STUN is not governed by CSP.
// The PDF viewer fits inside the same policy: pdf.js runs in a worker loaded from the site (worker-src 'self'),
// fetches its fonts and picture decoders from the site, compiles nothing with eval and uses no WebAssembly, so
// script-src stays 'self' with no 'unsafe-eval' or 'wasm-unsafe-eval'. PDF pages and TIFF pictures are drawn on
// canvases, and SVG drawings are <img> elements of blob: URLs, which img-src already allows.
// Word documents and Excel workbooks need nothing more: mammoth, DOMPurify and SheetJS are plain scripts from the
// site that compile no code while they run (their only Function() calls are a fallback for engines without
// globalThis and a setImmediate stand-in's path for code given as a string, neither of which they take), a
// document's pictures are data: (DOCX) or blob: (.doc) URLs, its styles are dropped rather than inlined, and
// nothing in it may be framed, embedded or posted (object-src, form-action).
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RELAY_LIST_PATH = join(ROOT_DIRECTORY, 'src', 'discovery', 'relays.json');
// A bare origin: no path, so the CSP source matches the relay exactly.
const RELAY_URL_PATTERN = /^wss:\/\/[a-z0-9.-]+(:\d+)?$/;

// Throws for anything but { own: [...], public: [...] } of bare wss:// origins.
export function validateRelayList(list) {
    const groups = [list?.own, list?.public];
    if (!groups.every(Array.isArray)) {
        throw new Error('relays.json must hold "own" and "public" lists');
    }

    const invalid = groups.flat().filter(url => typeof url !== 'string' || !RELAY_URL_PATTERN.test(url));
    if (invalid.length > 0) {
        throw new Error(`relays.json holds URLs that are not bare wss:// origins: ${invalid.join(', ')}`);
    }

    return { own: [...list.own], public: [...list.public] };
}

export async function readRelayListAsync(path = RELAY_LIST_PATH) {
    return validateRelayList(JSON.parse(await readFile(path, 'utf-8')));
}

export function connectSources(relayList) {
    return [
        "'self'",
        ...relayList.own.flatMap(url => [url, url.replace(/^wss:/, 'https:')]),
        ...relayList.public,
    ];
}

export function buildContentSecurityPolicy(relayList) {
    return [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' blob: data:",
        "media-src 'self' blob:",
        `connect-src ${connectSources(relayList).join(' ')}`,
        "worker-src 'self'",
        "manifest-src 'self'",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
    ].join('; ');
}
