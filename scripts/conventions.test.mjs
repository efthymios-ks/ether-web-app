// Repository rules that a linter would check, kept as tests so Invoke-Test.ps1 enforces them.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findEnglishText } from './englishText.mjs';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIRECTORY = join(ROOT_DIRECTORY, 'src');

// LG-01: the console sink is the only code that writes to the console.
const CONSOLE_ALLOWED = ['src/core/logSinks.ts'];

// Only the storage folder knows IndexedDB: the global, its `IDB*` types and the fake that tests run it on.
const STORAGE_DIRECTORY = 'src/storage/';
const INDEXED_DB_PATTERN = /\bindexedDB\b|\bIDB[A-Z]\w*|fake-indexeddb/;
// Test support that gives each test device its storage in memory.
const CLIENT_STORAGE_ALLOWED = ['src/client/clientHarness.ts'];

// The features that also depend on the device family or on a browser version are decided in one file, and the
// rest of the code asks it: only it reads the capability flags behind them.
const FEATURES_FILE = 'src/platform/features.ts';
const FEATURE_FLAG_PATTERN = /\bcapabilities\??\.\s*(folderInput|launchQueue)\b/;

// The words the user sees come from the translation files (src/app/localization), so no English literal reaches
// the page from src/app (englishText.mjs). Test support never reaches the page.
// The log viewer is the developer's tool behind ?debug=1: like the logs it shows, it stays English.
const ENGLISH_ALLOWED_DIRECTORIES = ['src/app/testing/', 'src/app/logViewer/'];

// Every library the site ships sits behind an interface of the app's own, so it can be replaced: only its
// adapter, the first file of its list, imports it, beside the tests and tools that must use the library itself.
// docs/Overview.md lists each interface.
const LIBRARY_IMPORTS_ALLOWED = Object.freeze({
    'dompurify': ['src/app/documents/domPurifySanitizer.ts'],
    'exifr': ['src/media/exifrMetadataParser.ts'],
    // The adapter's test asks jsQR which segments a code holds.
    'jsqr': ['src/qr/jsQrDecoder.ts', 'src/qr/jsQrDecoder.test.ts'],
    'mammoth': ['src/app/documents/mammothDocxConverter.ts'],
    'marked': ['src/app/documents/markedMarkdownConverter.ts'],
    'pdfjs-dist': ['src/app/documents/pdfJsEngine.ts'],
    // The developer's script that prints the debug site's address as a QR in the terminal: Node runs it as it
    // is, so it can't load the TypeScript adapter.
    'qrcode-generator': ['src/qr/qrcodeGeneratorEncoder.ts', 'scripts/print-qr.mjs'],
    'utif2': ['src/media/utifTiffCodec.ts'],
    // The test support that writes the compound files and workbooks the readers are tested on.
    'xlsx': ['src/media/office/sheetJs.ts', 'src/media/office/testing/compoundFixtures.ts'],
});

// What comes before a module name in an import: static, dynamic, type-only, a bare import, or a require.
const IMPORT_PREFIX = String.raw`(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)`;

// An import of the package or of a file in it, such as `pdfjs-dist/legacy/build/pdf.mjs`.
function importsPackage(text, name) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

    return new RegExp(`${IMPORT_PREFIX}['"]${escapedName}(?:[/?][^'"]*)?['"]`).test(text);
}

async function listScriptFilesAsync(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listScriptFilesAsync(path)));
        } else if (/\.mjs$/.test(entry.name)) {
            files.push(path);
        }
    }

    return files;
}

async function listSourceFilesAsync(directory, { includeTests = false } = {}) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listSourceFilesAsync(path, { includeTests })));
        } else if (/\.ts$/.test(entry.name) && (includeTests || !/\.test\.ts$/.test(entry.name))) {
            files.push(path);
        }
    }

    return files;
}

function toRepoPath(path) {
    return relative(ROOT_DIRECTORY, path).split(sep).join('/');
}

describe('source conventions', () => {
    it('never calls console outside the console sink (no-console)', async () => {
        // Arrange
        const files = await listSourceFilesAsync(SOURCE_DIRECTORY);
        const offenders = [];

        // Act
        for (const file of files) {
            const repoPath = toRepoPath(file);
            if (CONSOLE_ALLOWED.includes(repoPath)) {
                continue;
            }

            const text = await readFile(file, 'utf-8');
            if (/\bconsole\s*\./.test(text)) {
                offenders.push(repoPath);
            }
        }

        // Assert
        expect(offenders).toEqual([]);
    });

    it('names TypeScript files in camelCase', async () => {
        // Arrange
        const files = await listSourceFilesAsync(SOURCE_DIRECTORY);

        // Act
        const offenders = files
            .map(toRepoPath)
            .filter(path => !/^[a-z][a-zA-Z0-9]*(\.d)?\.ts$/.test(path.split('/').at(-1)));

        // Assert
        expect(offenders).toEqual([]);
    });

    it('keeps the network layer free of client, storage, media and UI imports (AR-01)', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(join(SOURCE_DIRECTORY, 'network'))).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (/from '\.\.\/(client|media|app|platform|qr|storage)\//.test(text)) {
                offenders.push(path);
            }
        }

        // Assert
        expect(offenders).toEqual([]);
    });

    it('keeps nearby discovery free of UI, client, storage, media and QR imports (AR-01)', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(join(SOURCE_DIRECTORY, 'discovery'))).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (/from '\.\.\/(app|client|media|qr|storage)\//.test(text)) {
                offenders.push(path);
            }
        }

        // Assert
        expect(files.length).toBeGreaterThan(0);
        expect(offenders).toEqual([]);
    });

    it('keeps the client free of UI imports (AR-01)', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(join(SOURCE_DIRECTORY, 'client'))).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (/from '\.\.\/(app|platform)\//.test(text)) {
                offenders.push(path);
            }
        }

        // Assert
        expect(offenders).toEqual([]);
    });

    it('gives the client its storage as ClientStorage, never by importing the storage folder (AR-01)', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(join(SOURCE_DIRECTORY, 'client'))).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (!CLIENT_STORAGE_ALLOWED.includes(path) && /from '\.\.\/storage\//.test(text)) {
                offenders.push(path);
            }
        }

        // Assert
        expect(offenders).toEqual([]);
    });

    it('reads the Folder and Open with Ether flags only where those features are decided', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(SOURCE_DIRECTORY)).map(toRepoPath);
        const readers = [];

        // Act
        for (const path of files) {
            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (FEATURE_FLAG_PATTERN.test(text)) {
                readers.push(path);
            }
        }

        // Assert
        expect(readers).toEqual([FEATURES_FILE]);
    });

    it('hands the page no English from src/app: its words come from the translation files', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(join(SOURCE_DIRECTORY, 'app'))).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            const isAllowed = ENGLISH_ALLOWED_DIRECTORIES.some(directory => path.startsWith(directory));
            if (isAllowed) {
                continue;
            }

            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            const findings = findEnglishText(text);
            offenders.push(...findings.map(finding => `${path}:${finding.line} ${finding.text} (${finding.reason})`));
        }

        // Assert
        expect(files.length).toBeGreaterThan(100);
        expect(offenders).toEqual([]);
    });


    it('keeps IndexedDB inside the storage folder, in tests too', async () => {
        // Arrange
        const files = (await listSourceFilesAsync(SOURCE_DIRECTORY, { includeTests: true })).map(toRepoPath);
        const offenders = [];

        // Act
        for (const path of files) {
            if (path.startsWith(STORAGE_DIRECTORY)) {
                continue;
            }

            const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
            if (INDEXED_DB_PATTERN.test(text)) {
                offenders.push(path);
            }
        }

        // Assert
        expect(files.some(path => path.startsWith(STORAGE_DIRECTORY))).toBe(true);
        expect(offenders).toEqual([]);
    });

    it('names an adapter for every runtime dependency', async () => {
        // Arrange
        const packageJson = JSON.parse(await readFile(join(ROOT_DIRECTORY, 'package.json'), 'utf-8'));

        // Act
        const dependencies = Object.keys(packageJson.dependencies ?? {}).sort();

        // Assert
        expect(Object.keys(LIBRARY_IMPORTS_ALLOWED).sort()).toEqual(dependencies);
    });

    it('imports each library only in its adapter, in tests too', async () => {
        // Arrange
        const sources = await listSourceFilesAsync(SOURCE_DIRECTORY, { includeTests: true });
        const scripts = await listScriptFilesAsync(join(ROOT_DIRECTORY, 'scripts'));
        const files = [...sources, ...scripts].map(toRepoPath);
        const texts = new Map(await Promise.all(files.map(async path => (
            [path, await readFile(join(ROOT_DIRECTORY, path), 'utf-8')]
        ))));
        const offenders = [];
        const adaptersWithout = [];

        // Act
        for (const [name, allowed] of Object.entries(LIBRARY_IMPORTS_ALLOWED)) {
            for (const [path, text] of texts) {
                if (!allowed.includes(path) && importsPackage(text, name)) {
                    offenders.push(`${path} imports ${name}`);
                }
            }

            if (!importsPackage(texts.get(allowed[0]) ?? '', name)) {
                adaptersWithout.push(`${allowed[0]} doesn't import ${name}`);
            }
        }

        // Assert
        expect(texts.size).toBeGreaterThan(100);
        expect(offenders).toEqual([]);
        expect(adaptersWithout).toEqual([]);
    });
});
