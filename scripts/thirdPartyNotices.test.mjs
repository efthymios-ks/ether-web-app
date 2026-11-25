// The licences shipped beside the site: every bundled library's text, found or composed, every copied file's,
// and never one left out.
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { COPIED_FILES, PDFJS_PACKAGE } from './copiedAssets.mjs';
import {
    bundledPackages,
    collectNoticesAsync,
    COPIED_FILE_RULES,
    ELECTED_LICENSES,
    findCopyrightLine,
    formatNotices,
    formatNoticesJson,
    partsOfCopiedFiles,
    readNoticeAsync,
} from './thirdPartyNotices.mjs';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..');

let scratchDirectory;

async function packageDirectoryAsync(manifest, files = {}) {
    scratchDirectory = await mkdtemp(join(tmpdir(), 'ether-notices-'));
    await writeFile(join(scratchDirectory, 'package.json'), JSON.stringify(manifest));
    for (const [name, text] of Object.entries(files)) {
        await writeFile(join(scratchDirectory, name), text);
    }

    return scratchDirectory;
}

// A node_modules folder holding one package with a part under a licence of its own.
async function rootWithPackageAsync() {
    scratchDirectory = await mkdtemp(join(tmpdir(), 'ether-notices-'));
    const packageDirectory = join(scratchDirectory, 'node_modules', 'viewer');
    await mkdir(join(packageDirectory, 'fonts'), { recursive: true });
    const manifest = { name: 'viewer', version: '2.0.0', license: 'Apache-2.0' };
    await writeFile(join(packageDirectory, 'package.json'), JSON.stringify(manifest));
    await writeFile(join(packageDirectory, 'LICENSE'), 'Apache License\r\nVersion 2.0\r\n');
    await writeFile(join(packageDirectory, 'fonts', 'LICENSE_FONT'), 'Font licence\n');

    return scratchDirectory;
}

const RULES = Object.freeze({
    viewer: [
        { prefix: 'build/' },
        { prefix: 'fonts/Sans', title: 'Sans font', license: 'OFL-1.1', licenseFiles: ['fonts/LICENSE_FONT'] },
    ],
});

describe('third-party notices', () => {
    afterEach(async () => {
        if (scratchDirectory != null) {
            await rm(scratchDirectory, { recursive: true, force: true });
            scratchDirectory = undefined;
        }
    });

    it('names each bundled package once, scoped and nested ones included, and skips the app\'s own files', () => {
        // Arrange
        const inputs = [
            'src/app/main.ts',
            'node_modules/jsqr/dist/jsQR.js',
            'node_modules/jsqr/dist/other.js',
            'node_modules\\exifr\\dist\\full.umd.js',
            'node_modules/@scope/name/index.js',
            'node_modules/outer/node_modules/inner/index.js',
        ];

        // Act
        const names = bundledPackages(inputs);

        // Assert
        expect(names).toEqual(['@scope/name', 'exifr', 'inner', 'jsqr']);
    });

    it('reads the copyright line out of a file\'s opening comment', () => {
        // Act & Assert
        expect(findCopyrightLine('//---\n//\n// Copyright (c) 2009 Kazuhiko Arase\n//\nvar a;'))
            .toBe('Copyright (c) 2009 Kazuhiko Arase');
        expect(findCopyrightLine('/*!\n * Copyright 2020 Someone */\n')).toBe('Copyright 2020 Someone');
        expect(findCopyrightLine('export const a = 1;')).toBeUndefined();
    });

    it('uses a package\'s own licence file when it has one', async () => {
        // Arrange
        const directory = await packageDirectoryAsync(
            { name: 'lib', version: '1.2.3', license: 'Apache-2.0' },
            { 'LICENSE': '  Apache License\r\nVersion 2.0  \r\n' },
        );

        // Act
        const notice = await readNoticeAsync(directory);

        // Assert
        expect(notice).toEqual({ name: 'lib', version: '1.2.3', license: 'Apache-2.0', text: 'Apache License\nVersion 2.0' });
    });

    it('drops the brackets around a licence expression', async () => {
        // Arrange
        const directory = await packageDirectoryAsync(
            { name: 'pako', version: '1.0.11', license: '(MIT AND Zlib)' },
            { 'LICENSE': 'The MIT License' },
        );

        // Act
        const notice = await readNoticeAsync(directory);

        // Assert
        expect(notice.license).toBe('MIT AND Zlib');
    });

    it('composes the MIT text under the entry file\'s copyright line for an MIT package without a licence file', async () => {
        // Arrange
        const directory = await packageDirectoryAsync(
            { name: 'qr', version: '2.0.4', license: 'MIT', main: 'qr.js' },
            { 'qr.js': '// Copyright (c) 2009 Kazuhiko Arase\nvar qr = 1;\n' },
        );

        // Act
        const notice = await readNoticeAsync(directory);

        // Assert
        expect(notice.text.startsWith('MIT License\n\nCopyright (c) 2009 Kazuhiko Arase\n\nPermission is hereby granted'))
            .toBe(true);
        expect(notice.text).toContain('shall be included in all copies or substantial portions');
    });

    it('fails rather than ship a package whose licence text it can\'t find', async () => {
        // Arrange
        const directory = await packageDirectoryAsync({ name: 'mystery', version: '0.0.1', license: 'GPL-3.0' });

        // Act & Assert
        await expect(readNoticeAsync(directory)).rejects.toThrow('No licence text found for the bundled package mystery');
    });

    it('lists a package offered under a choice under the licence Ether takes, with that text alone', async () => {
        // Arrange
        const directory = await packageDirectoryAsync(
            { name: 'zipper', version: '3.1.0', license: '(MIT OR GPL-3.0-or-later)' },
            { 'LICENSE.markdown': 'Pick one.\n\nThe MIT License\n\nCopyright (c) Zip\n\nGPL version 3\n\nGNU terms' },
        );
        const elections = {
            zipper: {
                offered: 'MIT OR GPL-3.0-or-later',
                license: 'MIT',
                file: 'LICENSE.markdown',
                start: 'The MIT License',
                end: 'GPL version 3',
            },
        };

        // Act
        const notice = await readNoticeAsync(directory, elections);

        // Assert
        expect(notice).toEqual({
            name: 'zipper',
            version: '3.1.0',
            license: 'MIT',
            text: 'The MIT License\n\nCopyright (c) Zip',
        });
    });

    it('fails when a package\'s terms no longer match the licence Ether took it under', async () => {
        // Arrange
        const directory = await packageDirectoryAsync(
            { name: 'zipper', version: '4.0.0', license: 'GPL-3.0-or-later' },
            { 'LICENSE': 'GNU terms' },
        );
        const elections = { zipper: { offered: 'MIT OR GPL-3.0-or-later', license: 'MIT', file: 'LICENSE' } };

        // Act & Assert
        await expect(readNoticeAsync(directory, elections))
            .rejects.toThrow('zipper is offered under GPL-3.0-or-later, not MIT OR GPL-3.0-or-later');
    });

    it('takes Word\'s JSZip under MIT and DOMPurify under Apache-2.0, and ships nothing under the GPL', async () => {
        // Act
        const notices = await Promise.all(Object.keys(ELECTED_LICENSES)
            .map(name => readNoticeAsync(join(ROOT_DIRECTORY, 'node_modules', name))));

        // Assert
        expect(notices.map(notice => `${notice.name} (${notice.license})`))
            .toEqual(['dompurify (Apache-2.0)', 'jszip (MIT)']);
        expect(notices[0]?.text).toContain('Apache License');
        expect(notices[1]?.text.startsWith('The MIT License')).toBe(true);
        expect(notices.map(notice => notice.text).join('\n')).not.toContain('GNU GENERAL PUBLIC LICENSE');
    });

    it('gives a copied file the licence of its part, each part once, and the package\'s own to the rest', () => {
        // Arrange
        const paths = ['build/worker.js', 'fonts/SansBold.ttf', 'fonts/SansItalic.ttf'];

        // Act
        const parts = partsOfCopiedFiles('viewer', paths, RULES);

        // Assert
        expect(parts.map(part => part.title)).toEqual(['Sans font']);
    });

    it('fails rather than copy a file whose licence no rule names', () => {
        // Act
        const check = () => partsOfCopiedFiles('viewer', ['extras/plugin.js'], RULES);

        // Assert
        expect(check).toThrow('No licence is known for extras/plugin.js, which the build copies from viewer');
    });

    it('lists a copied package with its parts, as text and as the dialog\'s data', async () => {
        // Arrange
        const rootDirectory = await rootWithPackageAsync();
        const copiedFiles = [
            { packageName: 'viewer', path: 'build/worker.js' },
            { packageName: 'viewer', path: 'fonts/Sans.ttf' },
        ];

        // Act
        const notices = await collectNoticesAsync({ inputPaths: [], copiedFiles, rootDirectory, rules: RULES });
        const text = formatNotices(notices);
        const data = JSON.parse(formatNoticesJson(notices));

        // Assert
        expect(notices.map(notice => `${notice.name} ${notice.version} ${notice.license}`))
            .toEqual(['viewer 2.0.0 Apache-2.0', 'viewer: Sans font 2.0.0 OFL-1.1']);
        expect(text).toContain('viewer: Sans font 2.0.0 (OFL-1.1)\n\nFont licence');
        expect(data.packages[1])
            .toEqual({ name: 'viewer: Sans font', version: '2.0.0', license: 'OFL-1.1', text: 'Font licence' });
    });

    it('covers what the site ships today: the bundled libraries and pdf.js with its fonts and decoders', async () => {
        // Arrange
        const inputs = [
            'node_modules/exifr/dist/full.umd.js',
            'node_modules/jsqr/dist/jsQR.js',
            'node_modules/qrcode-generator/dist/qrcode.js',
            'node_modules/pdfjs-dist/legacy/build/pdf.mjs',
            'node_modules/utif2/UTIF.js',
            'node_modules/pako/index.js',
            'node_modules/mammoth/lib/index.js',
            'node_modules/@xmldom/xmldom/lib/dom.js',
            'node_modules/base64-js/index.js',
            'node_modules/dingbat-to-unicode/dist/index.js',
            'node_modules/jszip/dist/jszip.min.js',
            'node_modules/lop/index.js',
            'node_modules/option/index.js',
            'node_modules/underscore/modules/index-all.js',
            'node_modules/xmlbuilder/lib/index.js',
            'node_modules/dompurify/dist/purify.es.mjs',
            'node_modules/marked/lib/marked.esm.js',
            'node_modules/xlsx/xlsx.mjs',
        ];

        // Act
        const notices = await collectNoticesAsync({
            inputPaths: inputs,
            copiedFiles: COPIED_FILES,
            rootDirectory: ROOT_DIRECTORY,
        });
        const text = formatNotices(notices);

        // Assert
        expect(notices.map(notice => `${notice.name} (${notice.license})`)).toEqual([
            '@xmldom/xmldom (MIT)',
            'base64-js (MIT)',
            'dingbat-to-unicode (BSD-2-Clause)',
            'dompurify (Apache-2.0)',
            'exifr (MIT)',
            'jsqr (Apache-2.0)',
            'jszip (MIT)',
            'jszip: immediate, inlined in its prebuilt file (MIT)',
            'jszip: lie, inlined in its prebuilt file (MIT)',
            'jszip: pako, inlined in its prebuilt file (MIT AND Zlib)',
            'jszip: setimmediate, inlined in its prebuilt file (MIT)',
            'lop (BSD-2-Clause)',
            'mammoth (BSD-2-Clause)',
            'marked (MIT)',
            'option (BSD-2-Clause)',
            'pako (MIT AND Zlib)',
            'pdfjs-dist (Apache-2.0)',
            'pdfjs-dist: core-js, inlined in the legacy build (MIT)',
            'pdfjs-dist: Foxit standard fonts (BSD-3-Clause)',
            'pdfjs-dist: JBIG2 decoder (BSD-3-Clause AND Apache-2.0)',
            'pdfjs-dist: OpenJPEG decoder (BSD-2-Clause)',
            'qrcode-generator (MIT)',
            'underscore (MIT)',
            'utif2 (MIT)',
            'xlsx (Apache-2.0)',
            'xmlbuilder (MIT)',
        ]);
        expect(notices.some(notice => /GPL/.test(notice.license))).toBe(false);
        expect(text).toContain('Copyright (c) 2009 Kazuhiko Arase');
        expect(text).toContain('Apache License');
        expect(text).toContain('The PDFium Authors');
        expect(text).toContain('Universite catholique de Louvain');
        expect(text).toMatch(/^Copyright \(c\) 2013.\d{4} Denis Pushkarev/m);
    });

    it('composes the MIT text of code a package inlines, under the copyright line its file carries', async () => {
        // Arrange
        const rootDirectory = await rootWithPackageAsync();
        await mkdir(join(rootDirectory, 'node_modules', 'viewer', 'build'));
        const source = "var shared = { version: '1.2.3', copyright: '© 2020 Polly Fill' };";
        await writeFile(join(rootDirectory, 'node_modules', 'viewer', 'build', 'viewer.js'), source);
        const part = {
            title: 'polyfills',
            license: 'MIT',
            file: 'build/viewer.js',
            copyright: /copyright: '([^']+)'/,
            version: /version: '([\d.]+)'/,
        };

        // Act
        const notices = await collectNoticesAsync({
            inputPaths: ['node_modules/viewer/build/viewer.js'],
            rootDirectory,
            rules: RULES,
            inlined: { viewer: [part] },
        });

        // Assert
        expect(notices[1]?.name).toBe('viewer: polyfills');
        expect(notices[1]?.version).toBe('1.2.3');
        expect(notices[1]?.text.startsWith('MIT License\n\nCopyright (c) 2020 Polly Fill\n\nPermission is hereby granted'))
            .toBe(true);
    });

    it('lists a package another one inlines under that package\'s own licence, found beside it', async () => {
        // Arrange
        const rootDirectory = await rootWithPackageAsync();
        const inlinedDirectory = join(rootDirectory, 'node_modules', 'deflate');
        await mkdir(inlinedDirectory);
        await writeFile(join(inlinedDirectory, 'package.json'), JSON.stringify({
            name: 'deflate',
            version: '1.0.11',
            license: '(MIT AND Zlib)',
        }));
        await writeFile(join(inlinedDirectory, 'LICENSE'), 'Deflate licence\n');

        // Act
        const notices = await collectNoticesAsync({
            inputPaths: ['node_modules/viewer/build/viewer.js'],
            rootDirectory,
            rules: RULES,
            inlined: { viewer: [{ title: 'deflate, inlined in its build', package: 'deflate' }] },
        });

        // Assert
        expect(notices.map(notice => `${notice.name} ${notice.version} ${notice.license} ${notice.text}`)).toEqual([
            'viewer 2.0.0 Apache-2.0 Apache License\nVersion 2.0',
            'viewer: deflate, inlined in its build 1.0.11 MIT AND Zlib Deflate licence',
        ]);
    });

    it('fails rather than ship inlined code whose copyright line it can\'t find', async () => {
        // Arrange
        const rootDirectory = await rootWithPackageAsync();
        await mkdir(join(rootDirectory, 'node_modules', 'viewer', 'build'));
        await writeFile(join(rootDirectory, 'node_modules', 'viewer', 'build', 'viewer.js'), 'var nothing;');
        const part = { title: 'polyfills', license: 'MIT', file: 'build/viewer.js', copyright: /©(.*)/, version: /v(\d)/ };

        // Act
        const collecting = collectNoticesAsync({
            inputPaths: ['node_modules/viewer/build/viewer.js'],
            rootDirectory,
            rules: RULES,
            inlined: { viewer: [part] },
        });

        // Assert
        await expect(collecting).rejects.toThrow('No copyright line found for polyfills in viewer/build/viewer.js');
    });

    it('knows the licence of every pdf.js file the build copies, and each one is there to copy', async () => {
        // Arrange
        const paths = COPIED_FILES.filter(file => file.packageName === PDFJS_PACKAGE).map(file => file.path);

        // Act
        const parts = partsOfCopiedFiles(PDFJS_PACKAGE, paths);
        const missing = [];
        for (const path of [...paths, ...parts.flatMap(part => part.licenseFiles)]) {
            await access(join(ROOT_DIRECTORY, 'node_modules', PDFJS_PACKAGE, path)).catch(() => missing.push(path));
        }

        // Assert
        expect(parts).toHaveLength(COPIED_FILE_RULES[PDFJS_PACKAGE].filter(rule => rule.licenseFiles != null).length);
        expect(missing).toEqual([]);
    });
});
