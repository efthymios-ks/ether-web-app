// PW-01, PW-04, PK-07, PK-10: the web app manifest. Every address in it is relative, since the site is served
// under /<repo>/ on GitHub Pages, its share target is the address the service worker takes, and its file handler
// opens the address the page reads.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OPEN_LAUNCH_FILES, OPEN_LAUNCH_PARAMETER } from '../src/app/sharing/shareLaunch.ts';
import { isShareRequest } from '../src/sw/shareTarget.ts';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_URL = 'https://user.example/ether-web-app/manifest.webmanifest';
const SCOPE_URL = 'https://user.example/ether-web-app/';

async function readManifestAsync() {
    return JSON.parse(await readFile(join(ROOT_DIRECTORY, 'public', 'manifest.webmanifest'), 'utf-8'));
}

function isRelative(address) {
    return !/^[a-z][a-z0-9+.-]*:/i.test(address) && !address.startsWith('/');
}

describe('manifest.webmanifest', () => {
    it('keeps every address relative, so the app works under a sub-path (PW-04)', async () => {
        // Arrange
        const manifest = await readManifestAsync();

        // Act
        const addresses = [
            manifest.id,
            manifest.start_url,
            manifest.scope,
            manifest.share_target.action,
            ...manifest.file_handlers.map(handler => handler.action),
            ...manifest.icons.map(icon => icon.src),
        ];

        // Assert
        expect(addresses.filter(address => !isRelative(address))).toEqual([]);
        expect(new URL(manifest.scope, MANIFEST_URL).href).toBe(SCOPE_URL);
    });

    it('takes files of any type by multipart POST, at the address the service worker handles (PK-07)', async () => {
        // Arrange
        const { share_target: shareTarget } = await readManifestAsync();

        // Act
        const action = new URL(shareTarget.action, MANIFEST_URL).href;

        // Assert
        expect(shareTarget.method).toBe('POST');
        expect(shareTarget.enctype).toBe('multipart/form-data');
        expect(shareTarget.params.files).toEqual([{ name: 'files', accept: ['*/*'] }]);
        expect(action.startsWith(SCOPE_URL)).toBe(true);
        expect(isShareRequest({ method: 'POST', url: action }, SCOPE_URL)).toBe(true);
    });

    it('names the title, text and link fields, so Android never turns shared text into a file (PK-07)', async () => {
        // Arrange
        const { share_target: shareTarget } = await readManifestAsync();

        // Act
        const { title, text, url } = shareTarget.params;

        // Assert
        expect([title, text, url]).toEqual(['title', 'text', 'url']);
    });

    it('opens files at the address the page takes them from, all in one window (PK-10)', async () => {
        // Arrange
        const { file_handlers: fileHandlers } = await readManifestAsync();

        // Act
        const [handler] = fileHandlers;
        const action = new URL(handler.action, MANIFEST_URL);

        // Assert
        expect(fileHandlers).toHaveLength(1);
        expect(action.href.startsWith(SCOPE_URL)).toBe(true);
        expect(action.searchParams.get(OPEN_LAUNCH_PARAMETER)).toBe(OPEN_LAUNCH_FILES);
        expect(handler.launch_type).toBe('single-client');
    });

    it('opens a short list of photo, video, PDF and ZIP types, each with its extensions (PK-10)', async () => {
        // Arrange
        const [handler] = (await readManifestAsync()).file_handlers;

        // Act
        const types = Object.keys(handler.accept);
        const extensions = Object.values(handler.accept).flat();

        // Assert
        expect(types.every(type => /^(image|video|application)\/[a-z0-9.+-]+$/.test(type))).toBe(true);
        expect(extensions.every(extension => /^\.[a-z0-9]+$/.test(extension))).toBe(true);
        expect(new Set(extensions).size).toBe(extensions.length);
        expect(extensions.length).toBeLessThanOrEqual(10);
    });

    it('opens a share in a window of its own, so an open window is never navigated (PK-07)', async () => {
        // Arrange
        const manifest = await readManifestAsync();

        // Act
        const mode = manifest.launch_handler.client_mode;

        // Assert
        expect(mode).toBe('navigate-new');
    });
});
