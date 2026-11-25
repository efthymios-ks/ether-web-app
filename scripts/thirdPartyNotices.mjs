// The licences of everything third-party the site ships: the packages bundled into its scripts (the main bundle,
// its lazy chunks and the service worker, read from esbuild's inputs) and the package files the build copies
// beside them, such as pdf.js's worker, fonts and picture decoders. They leave the build twice: as licenses.txt,
// plain text beside the site, and as licenses.json, which the Open-source licenses dialog lists.
// MIT, BSD and Apache-2.0 ask that a library's notice travels with every copy of it, minified or not. The build
// fails when something it ships has no licence text it can find, so a new dependency can't ship without one.
// A package offered under a choice of licences is listed under the one Ether takes it under (ELECTED_LICENSES).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const PACKAGE_IN_PATH = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/g;

const MIT_PERMISSION = 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software '
    + 'and associated documentation files (the "Software"), to deal in the Software without restriction, including '
    + 'without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies '
    + 'of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following '
    + 'conditions:\n\n'
    + 'The above copyright notice and this permission notice shall be included in all copies or substantial portions '
    + 'of the Software.\n\n'
    + 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED '
    + 'TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL '
    + 'THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF '
    + 'CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER '
    + 'DEALINGS IN THE SOFTWARE.';

// Files a package ships under licences of their own, by the start of their path inside the package. A copied
// file must match one of its package's rules: a rule without licence files says the file falls under the
// package's own licence; the others name the part, its licence and the files that hold its text.
export const COPIED_FILE_RULES = Object.freeze({
    'pdfjs-dist': Object.freeze([
        { prefix: 'build/' },
        { prefix: 'legacy/build/' },
        {
            prefix: 'standard_fonts/Foxit',
            title: 'Foxit standard fonts',
            license: 'BSD-3-Clause',
            licenseFiles: ['standard_fonts/LICENSE_FOXIT'],
        },
        {
            prefix: 'wasm/jbig2',
            title: 'JBIG2 decoder',
            license: 'BSD-3-Clause AND Apache-2.0',
            licenseFiles: ['wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_JBIG2'],
        },
        {
            prefix: 'wasm/openjpeg',
            title: 'OpenJPEG decoder',
            license: 'BSD-2-Clause',
            licenseFiles: ['wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_PDFJS_OPENJPEG'],
        },
    ]),
});

// The packages that bundled files come from, by name ("jsqr", "@scope/name"), from esbuild's input paths;
// a package nested in another's node_modules counts as itself.
export function bundledPackages(inputPaths) {
    const names = new Set();
    for (const path of inputPaths) {
        const name = [...path.matchAll(PACKAGE_IN_PATH)].at(-1)?.[1];
        if (name != null) {
            names.add(name.replace('\\', '/'));
        }
    }

    return [...names].sort();
}

// "// Copyright (c) 2009 Kazuhiko Arase" in the head of a package's entry file, without the comment marks.
export function findCopyrightLine(source) {
    const line = /^[\s/*#!]*(copyright\b.*)$/im.exec(source.slice(0, 4000))?.[1];

    return line?.replace(/\s*\*\/\s*$/, '').trim();
}

function normalizeText(text) {
    return text.replace(/\r\n?/g, '\n').trim();
}

// "MIT AND Zlib" for a manifest's "(MIT AND Zlib)".
function licenseId(manifest) {
    return typeof manifest.license === 'string' ? manifest.license.replace(/^\((.*)\)$/, '$1') : manifest.license;
}

// Packages offered under a choice of licences, and the one Ether takes each under. `offered` must match what the
// package says, so an update that changes its terms fails the build; `file` holds the elected licence's text,
// cut out from `start` to just before `end` when the file holds more than one. Ether ships nothing under the GPL.
export const ELECTED_LICENSES = Object.freeze({
    'dompurify': Object.freeze({ offered: 'MPL-2.0 OR Apache-2.0', license: 'Apache-2.0', file: 'LICENSE' }),
    'jszip': Object.freeze({
        offered: 'MIT OR GPL-3.0-or-later',
        license: 'MIT',
        file: 'LICENSE.markdown',
        start: 'The MIT License',
        end: 'GPL version 3',
    }),
});

// The elected licence's notice; throws when the package's terms or its licence file aren't what the election says.
async function readElectedNoticeAsync(packageDirectory, manifest, election) {
    const offered = licenseId(manifest);
    if (offered !== election.offered) {
        throw new Error(`${manifest.name} is offered under ${offered}, not ${election.offered} as its election says`);
    }

    const text = normalizeText(await readFile(join(packageDirectory, election.file), 'utf-8'));
    const start = election.start == null ? 0 : text.indexOf(election.start);
    const end = election.end == null ? text.length : text.indexOf(election.end, start);
    if (start < 0 || end < 0) {
        throw new Error(`The ${election.license} text of ${manifest.name} isn't in its ${election.file}`);
    }

    const elected = text.slice(start, end).trim();

    return { name: manifest.name, version: manifest.version, license: election.license, text: elected };
}

// A package's name, version, licence id and licence text: the elected licence of a package offered under a choice,
// its own licence file, or for an MIT package without one, the MIT text under the copyright line of its entry file.
export async function readNoticeAsync(packageDirectory, elections = ELECTED_LICENSES) {
    const manifest = JSON.parse(await readFile(join(packageDirectory, 'package.json'), 'utf-8'));
    const election = elections[manifest.name];
    if (election != null) {
        return readElectedNoticeAsync(packageDirectory, manifest, election);
    }

    const license = licenseId(manifest);
    const licenseFile = (await readdir(packageDirectory)).find(name => LICENSE_FILE.test(name));
    if (licenseFile != null) {
        const text = await readFile(join(packageDirectory, licenseFile), 'utf-8');

        return { name: manifest.name, version: manifest.version, license, text: normalizeText(text) };
    }

    const entry = await readFile(join(packageDirectory, manifest.main ?? 'index.js'), 'utf-8').catch(() => '');
    const copyright = findCopyrightLine(entry);
    if (license === 'MIT' && copyright != null) {
        const text = `MIT License\n\n${copyright}\n\n${MIT_PERMISSION}`;

        return { name: manifest.name, version: manifest.version, license, text };
    }

    throw new Error(`No licence text found for the bundled package ${manifest.name} (${license ?? 'no licence'})`);
}

// The rules of the parts that the copied files of one package belong to, each once, in the order of the rules.
// Throws for a file no rule covers, so nothing is copied without its licence being known.
export function partsOfCopiedFiles(packageName, paths, rules = COPIED_FILE_RULES) {
    const packageRules = rules[packageName] ?? [];
    const used = new Set();
    for (const path of paths) {
        const rule = packageRules.find(candidate => path.startsWith(candidate.prefix));
        if (rule == null) {
            throw new Error(`No licence is known for ${path}, which the build copies from ${packageName}`);
        }

        used.add(rule);
    }

    return packageRules.filter(rule => used.has(rule) && rule.licenseFiles != null);
}

// One notice for each part: "pdfjs-dist: JBIG2 decoder", the package's version, the part's licence and its texts.
async function readPartNoticesAsync(packageDirectory, packageNotice, parts) {
    return Promise.all(parts.map(async part => {
        const texts = await Promise.all(part.licenseFiles
            .map(async file => normalizeText(await readFile(join(packageDirectory, file), 'utf-8'))));

        return {
            name: `${packageNotice.name}: ${part.title}`,
            version: packageNotice.version,
            license: part.license,
            text: texts.join('\n\n\n'),
        };
    }));
}

// Code a package carries inside its own files. A part with `file` has no licence file of its own: the MIT text is
// composed under the copyright line, and the version read, from the package's file that holds it. A part with
// `package` is another package, whose own licence travels with it; it is read from that package beside it.
// pdf.js's legacy build, both the library and its worker, inlines core-js; JSZip's prebuilt file, which mammoth
// takes in the browser, inlines pako, lie, immediate and setimmediate.
export const INLINED_PARTS = Object.freeze({
    'pdfjs-dist': Object.freeze([
        {
            title: 'core-js, inlined in the legacy build',
            license: 'MIT',
            file: 'legacy/build/pdf.mjs',
            copyright: /copyright: '([^']+)'/,
            version: /core-js\/blob\/v(\d+\.\d+\.\d+)\/LICENSE/,
        },
    ]),
    'jszip': Object.freeze([
        { title: 'pako, inlined in its prebuilt file', package: 'pako' },
        { title: 'lie, inlined in its prebuilt file', package: 'lie' },
        { title: 'immediate, inlined in its prebuilt file', package: 'immediate' },
        { title: 'setimmediate, inlined in its prebuilt file', package: 'setimmediate' },
    ]),
});

// The folder of a package that another one inlines: in the inlining package's own node_modules, else at the top.
async function inlinedPackageDirectoryAsync(packageDirectory, rootDirectory, name) {
    const nested = join(packageDirectory, 'node_modules', ...name.split('/'));
    try {
        await readFile(join(nested, 'package.json'));

        return nested;
    } catch {
        return join(rootDirectory, 'node_modules', ...name.split('/'));
    }
}

// One notice for each part a package inlines; throws when its copyright line, version or licence can't be found.
export async function readInlinedNoticesAsync(packageDirectory, packageNotice, parts, rootDirectory) {
    return Promise.all(parts.map(async part => {
        if (part.package != null) {
            const directory = await inlinedPackageDirectoryAsync(packageDirectory, rootDirectory, part.package);
            const notice = await readNoticeAsync(directory);

            return { ...notice, name: `${packageNotice.name}: ${part.title}` };
        }

        const source = await readFile(join(packageDirectory, part.file), 'utf-8');
        const copyright = part.copyright.exec(source)?.[1]?.replace(/^©\s*/, '');
        const version = part.version.exec(source)?.[1];
        if (copyright == null || version == null) {
            throw new Error(`No copyright line found for ${part.title} in ${packageNotice.name}/${part.file}`);
        }

        return {
            name: `${packageNotice.name}: ${part.title}`,
            version,
            license: part.license,
            text: `MIT License\n\nCopyright (c) ${copyright}\n\n${MIT_PERMISSION}`,
        };
    }));
}

function compareNotices(first, second) {
    return first.name.localeCompare(second.name, 'en');
}

// Every notice the site owes: one for each package bundled into a script or copied from, one for each part of a
// package that is copied under a licence of its own, and one for each part a shipped package inlines.
// `copiedFiles` lists what the build copies, as { packageName, path }, with the path inside the package.
// Sorted by name.
export async function collectNoticesAsync({
    inputPaths,
    copiedFiles = [],
    rootDirectory,
    rules = COPIED_FILE_RULES,
    inlined = INLINED_PARTS,
}) {
    const copiedByPackage = new Map();
    for (const { packageName, path } of copiedFiles) {
        copiedByPackage.set(packageName, [...(copiedByPackage.get(packageName) ?? []), path.replaceAll('\\', '/')]);
    }

    const names = [...new Set([...bundledPackages(inputPaths), ...copiedByPackage.keys()])].sort();
    const notices = [];
    for (const name of names) {
        const packageDirectory = join(rootDirectory, 'node_modules', ...name.split('/'));
        const notice = await readNoticeAsync(packageDirectory);
        const parts = partsOfCopiedFiles(name, copiedByPackage.get(name) ?? [], rules);
        notices.push(
            notice,
            ...(await readPartNoticesAsync(packageDirectory, notice, parts)),
            ...(await readInlinedNoticesAsync(packageDirectory, notice, inlined[name] ?? [], rootDirectory)),
        );
    }

    return notices.sort(compareNotices);
}

// licenses.txt: every notice, its name, version and licence above its text.
export function formatNotices(notices) {
    const intro = 'Ether ships these open-source libraries. Each one\'s licence follows its name and version.';
    const sections = notices.map(notice => `${notice.name} ${notice.version} (${notice.license})\n\n${notice.text}`);

    return `${[intro, ...sections].join('\n\n\n')}\n`;
}

// licenses.json: what the Open-source licenses dialog reads (src/app/settings/licenses.ts).
export function formatNoticesJson(notices) {
    const packages = notices.map(({ name, version, license, text }) => ({ name, version, license, text }));

    return `${JSON.stringify({ packages })}\n`;
}
