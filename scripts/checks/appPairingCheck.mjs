// End-to-end check of the built app in real Chromium: two isolated browser contexts (two devices,
// each with its own storage) open Home with the sidebar beside the pane, which offers Pair with a code, then pair
// through it alone: Show my code and Copy code on one, Paste a code and Copy code on the other,
// Paste reply on the first, with no code shown as text; the copied text is a bare Base32 code; the check codes
// match; one sends a file, which its list shows as sent, the other accepts it (Ask before receiving is on by
// default), sees New, selects the file in its list, taps Download ZIP (1) and gets ether_yyyyMMdd_HHmm.zip,
// which holds exactly the same bytes, after which New is gone; a text file and a password-protected PDF open in
// the viewer, the PDF after its password, a Markdown file and a web page on their Preview and then on
// Raw, with no script of the page run and nothing loaded from the web, and so do Word documents and Excel
// workbooks, locked ones after theirs, all with nothing the Content Security Policy blocks; a QuickTime .mov plays
// in the viewer; a dark system starts dark.
//
// Share target (PK-07, PK-08): a form posted to the share address, as the system's share sheet posts it,
// is taken by the service worker. Posted from a second window while A is connected,
// A asks "Send 2 shared files to B?", Send moves them with the same bytes, and A's stored copies go once the batch
// has ended. Posted with no Ether page open, the files wait on Home with Discard, and the storage estimate counts
// them. The share sheet itself can't be driven from here: the form stands in for it.
//
// Open with Ether (PK-10): a second window opened at the file handler's address, which a stand-in launch queue
// hands a file, says the file waits in the open window; told by the service worker, connected A asks to send it.
//
//   npm run check:app            builds first, then runs
//   node scripts/checks/appPairingCheck.mjs --no-build
//   npm run check:speed          pairs, then reads the transfer rate (see measureSpeedAsync)
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium } from 'playwright-core';
import { buildPdf } from './pdfFixtures.mjs';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STEP_TIMEOUT_MS = 30_000;
const FILE_SIZE = 3 * 1024 * 1024 + 123;
const SHARED_FILE_SIZE = 2 * 1024 * 1024 + 77;
// --speed: the generated file when none is given, how long the rate is read, and the first lines left out.
const SPEED_FILE_BYTES = 512 * 1000 * 1000;
const SPEED_SAMPLE_MS = 30_000;
const SPEED_WARMUP_LINES = 3;
// The cache the service worker keeps shared files in (SHARE_CACHE_NAME in src/core/shareInbox.ts).
const SHARE_CACHE_NAME = 'ether.shared';

const results = [];

function findBrowser() {
    const local = process.env.LOCALAPPDATA ?? '';
    const caches = [
        { root: join(local, 'ms-playwright'), executable: ['chrome-win64', 'chrome.exe'] },
        { root: join(homedir(), '.cache', 'ms-playwright'), executable: ['chrome-linux', 'chrome'] },
    ];
    const fromCaches = caches.flatMap(cache => (existsSync(cache.root) ? readdirSync(cache.root) : [])
        .filter(name => /^chromium-\d+$/.test(name))
        .sort((first, second) => Number(second.split('-')[1]) - Number(first.split('-')[1]))
        .map(build => join(cache.root, build, ...cache.executable)));
    const installed = [
        join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];

    return [process.env.CHROME_PATH, ...fromCaches, ...installed].find(path => path && existsSync(path));
}

function findFreePortAsync() {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
        server.on('error', reject);
    });
}

async function startServerAsync(port) {
    const server = spawn(process.execPath, [join(ROOT_DIRECTORY, 'scripts', 'serve.mjs'), '--port', String(port), '--host', '127.0.0.1'], {
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise((resolve, reject) => {
        server.stdout.on('data', chunk => {
            if (String(chunk).includes('Serving dist')) {
                resolve();
            }
        });
        server.on('exit', code => reject(new Error(`server exited with ${code}`)));
    });

    return server;
}

function withTimeoutAsync(promise, ms, description) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms: ${description}`)), ms);
    });

    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function stepAsync(name, runAsync, timeoutMs = STEP_TIMEOUT_MS) {
    try {
        const detail = await withTimeoutAsync(runAsync(), timeoutMs, name);
        results.push({ name, isPassed: true });
        process.stdout.write(`PASS  ${name}${detail ? ` — ${detail}` : ''}\n`);

        return detail;
    } catch (error) {
        results.push({ name, isPassed: false });
        process.stdout.write(`FAIL  ${name} — ${error.message}\n`);
        throw error;
    }
}

// The checks read the English words: each device's browser prefers English, whatever the system's language.
async function openDeviceAsync(browser, url, colorScheme = 'light') {
    const context = await browser.newContext({
        colorScheme,
        locale: 'en-US',
        acceptDownloads: true,
        viewport: { width: 1280, height: 800 },
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Whatever the Content Security Policy blocks, kept for the viewer step.
    await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', event => {
            const violation = `${event.violatedDirective} ${event.blockedURI}`;
            globalThis.cspViolations = [...(globalThis.cspViolations ?? []), violation];
        });
    });
    await page.goto(url);

    return { context, page, errors };
}

// The Word documents and Excel workbooks to send, built by the same fixture builders the unit tests use:
// esbuild bundles them for Node into a file of their own, which is imported and then removed.
// A short H.264 clip recorded in the page, its ftyp brands rewritten to QuickTime's 'qt  ' as a .mov from a phone
// carries them. Undefined where the browser records no H.264 MP4.
async function recordQuickTimeAsync(page) {
    const bytes = await page.evaluate(async () => {
        const type = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1']
            .find(candidate => MediaRecorder.isTypeSupported(candidate));
        if (type == null) {
            return undefined;
        }

        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const drawing = canvas.getContext('2d');
        let frame = 0;
        const timer = setInterval(() => {
            drawing.fillStyle = `hsl(${(frame++ * 12) % 360} 70% 50%)`;
            drawing.fillRect(0, 0, canvas.width, canvas.height);
        }, 33);
        const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type });
        const chunks = [];
        recorder.ondataavailable = event => chunks.push(event.data);
        const stopped = new Promise(resolve => {
            recorder.onstop = resolve;
        });
        recorder.start();
        await new Promise(resolve => setTimeout(resolve, 1000));
        recorder.stop();
        await stopped;
        clearInterval(timer);

        return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    });
    if (bytes == null) {
        return undefined;
    }

    // ftyp: size, 'ftyp', major brand, minor version, compatible brands.
    const movie = Buffer.from(bytes);
    const ftypSize = movie.readUInt32BE(0);
    for (let offset = 8; offset < ftypSize; offset += 4) {
        if (offset !== 12) {
            movie.write('qt  ', offset, 'latin1');
        }
    }

    return movie;
}

async function buildOfficeFilesAsync() {
    const outfile = join(tmpdir(), `ether-office-fixtures-${process.pid}.mjs`);
    await esbuild.build({
        entryPoints: [join(ROOT_DIRECTORY, 'src', 'media', 'office', 'testing', 'checkFixtures.ts')],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'esm',
        logLevel: 'warning',
    });
    try {
        const fixtures = await import(pathToFileURL(outfile).href);

        return { password: fixtures.CHECK_PASSWORD, files: await fixtures.buildOfficeCheckFilesAsync() };
    } finally {
        await rm(outfile, { force: true });
    }
}

// A code is Base32 (A–Z, 2–7) and carries a version, keys and addresses, so it is never short.
const CODE_SHAPE = /^[A-Z2-7]{40,400}$/;

// Copies the bare code under this device's QR (kind "offer") or the reply's (kind "reply").
async function copyCodeAsync(page, kind) {
    const button = page.locator(`.qr-figure[data-kind="${kind}"] [data-action="copy-code"]`).first();
    const label = (await button.innerText()).trim();
    if (label !== 'Copy code') {
        throw new Error(`the copy button reads "${label}"`);
    }

    await button.click();
    await page.locator(`.qr-figure[data-kind="${kind}"] [data-action="copy-code"][data-state="copied"]`).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (!CODE_SHAPE.test(copied)) {
        throw new Error(`the clipboard holds no bare ${kind} code (${copied.slice(0, 40)}…, ${copied.length} characters)`);
    }

    const isShownAsText = await page.evaluate(code => document.body.innerText.replace(/\s+/g, '').includes(code), copied);
    if (isShownAsText || (await page.locator('textarea, .pairing-code').count()) > 0) {
        throw new Error('the code is shown as text, or a code box is on the page');
    }

    return copied;
}

async function pasteCodeAsync(page, screen, code) {
    await page.evaluate(text => navigator.clipboard.writeText(text), code);
    await page.locator(`.pairing-screen[data-screen="${screen}"] [data-action="paste-code"]`).first().click();
}

async function stepTextAsync(page, screen) {
    const step = page.locator(`.pairing-screen[data-screen="${screen}"] .pairing-header .pairing-step`);

    return (await step.innerText()).trim();
}

// Reads a store-only ZIP (ZIP64 included) and returns its entries as { name, data }.
function readZipEntries(buffer) {
    const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) {
        throw new Error('no end of central directory');
    }

    let count = buffer.readUInt16LE(end + 10);
    let offset = buffer.readUInt32LE(end + 16);
    if (offset === 0xffffffff || count === 0xffff) {
        const zip64End = Number(buffer.readBigUInt64LE(end - 20 + 8));
        count = Number(buffer.readBigUInt64LE(zip64End + 32));
        offset = Number(buffer.readBigUInt64LE(zip64End + 48));
    }

    const entries = [];
    for (let index = 0, pointer = offset; index < count; index++) {
        if (buffer.readUInt32LE(pointer) !== 0x02014b50) {
            throw new Error('bad central directory entry');
        }

        const method = buffer.readUInt16LE(pointer + 10);
        let size = buffer.readUInt32LE(pointer + 20);
        const nameLength = buffer.readUInt16LE(pointer + 28);
        const extraLength = buffer.readUInt16LE(pointer + 30);
        const commentLength = buffer.readUInt16LE(pointer + 32);
        let localOffset = buffer.readUInt32LE(pointer + 42);
        const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength);
        const extra = buffer.subarray(pointer + 46 + nameLength, pointer + 46 + nameLength + extraLength);
        for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
            if (extra.readUInt16LE(at) !== 0x0001) {
                continue;
            }

            let field = at + 4;
            if (buffer.readUInt32LE(pointer + 24) === 0xffffffff) {
                field += 8;
            }

            if (size === 0xffffffff) {
                size = Number(extra.readBigUInt64LE(field));
                field += 8;
            }

            if (localOffset === 0xffffffff) {
                localOffset = Number(extra.readBigUInt64LE(field));
            }
        }

        if (method !== 0) {
            throw new Error(`${name} is compressed (method ${method}); Ether writes store-only ZIPs`);
        }

        const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
        entries.push({ name, data: buffer.subarray(dataStart, dataStart + size) });
        pointer += 46 + nameLength + extraLength + commentLength;
    }

    return entries;
}

// Posts files to the share address from `page`, as the browser does for the manifest's share_target: a multipart
// form with the files in `files`, and a title, text and link beside them. Resolves once the page it lands on loaded.
async function postShareAsync(page, appUrl, files) {
    await page.setContent(`<!doctype html>
        <form method="post" enctype="multipart/form-data" action="${appUrl}share">
            <input type="file" name="files" multiple>
            <input type="text" name="title" value="A shared title">
            <input type="text" name="text" value="Some shared text">
            <input type="text" name="url" value="https://example.test/shared-link">
        </form>`);
    if (files.length > 0) {
        await page.locator('input[type="file"]').setInputFiles(files);
    }

    await Promise.all([
        page.waitForURL(address => address.href.startsWith(appUrl) && !address.pathname.endsWith('/share')),
        page.evaluate(() => document.querySelector('form').submit()),
    ]);
    await page.waitForLoadState('load');
}

// Opens `page` as the file manager opens the installed app with `files`: at the file handler's address, as the
// installed app, with a launch queue that hands it the files. A browser tab has neither, so stand-ins for
// `window.launchQueue` and `matchMedia('(display-mode: standalone)')` take their place.
async function openWithEtherAsync(page, appUrl, files) {
    const launched = files.map(file => ({
        name: file.name,
        type: file.mimeType,
        base64: file.buffer.toString('base64'),
    }));
    await page.addInitScript(items => {
        const standalone = '(display-mode: standalone)';
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = query => {
            const list = matchMedia(query);
            if (query === standalone) {
                Object.defineProperty(list, 'matches', { value: true });
            }

            return list;
        };
        const handles = items.map(item => {
            const bytes = Uint8Array.from(atob(item.base64), character => character.charCodeAt(0));
            const file = new File([bytes], item.name, { type: item.type });

            return { kind: 'file', getFile: async () => file };
        });
        const launchQueue = { setConsumer: consumer => setTimeout(() => consumer({ files: handles }), 50) };
        Object.defineProperty(window, 'launchQueue', { value: launchQueue, configurable: true });
    }, launched);
    await page.goto(`${appUrl}?open=files`);
}

// The shared files the page's inbox cache still holds.
function countStoredSharesAsync(page) {
    return page.evaluate(async name => {
        if (!await caches.has(name)) {
            return 0;
        }

        return (await (await caches.open(name)).keys()).length;
    }, SHARE_CACHE_NAME);
}

async function waitForAsync(readAsync, isDone, description) {
    const deadline = Date.now() + STEP_TIMEOUT_MS / 2;
    for (;;) {
        const value = await readAsync();
        if (isDone(value)) {
            return value;
        }

        if (Date.now() > deadline) {
            throw new Error(`${description}: still ${JSON.stringify(value)}`);
        }

        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

// The session's one list, received and sent files together.
function filesOf(page) {
    return page.locator('.files-panel');
}

// Selects exactly these received files in the list, downloads them as one ZIP and returns its entries.
async function downloadReceivedZipAsync(page, names) {
    const received = filesOf(page);
    for (const name of names) {
        await received.locator('.file-row[data-direction="in"][data-state="done"]', { hasText: name })
            .locator('.file-open[aria-label*="Not downloaded yet"]')
            .waitFor({ timeout: STEP_TIMEOUT_MS });
    }

    if (await received.locator('[data-action="select"][aria-pressed="true"]').count() === 0) {
        await received.locator('[data-action="select"]').click();
    }

    for (const row of await received.locator('.file-row[data-direction="in"]').all()) {
        const box = row.locator('.file-check-box');
        const text = (await row.textContent()) ?? '';
        await (names.some(name => text.includes(name)) ? box.check() : box.uncheck());
    }

    const download = page.waitForEvent('download', { timeout: STEP_TIMEOUT_MS });
    await received.locator('.selection-bar [data-action="download-zip"]').click();
    const zip = await download;
    const path = join(tmpdir(), `ether-check-${Date.now()}.zip`);
    await zip.saveAs(path);

    return readZipEntries(await readFile(path));
}

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

// --speed [--speed-file=<path>]: A sends the file (or a generated one) and the sender's own once-a-second rate lines
// ("… (65.4%) 28.0 MiB/s") are read from its console for SPEED_SAMPLE_MS; the first SPEED_WARMUP_LINES are left
// out and the median is printed. The transfer needn't finish. Both devices share this computer, so the numbers
// compare builds on one machine, not networks. The given file is only read.
async function measureSpeedAsync(first, second) {
    const given = process.argv.find(argument => argument.startsWith('--speed-file='))?.slice('--speed-file='.length);
    const path = given ?? join(tmpdir(), `ether-speed-${process.pid}.bin`);
    if (given == null) {
        await writeFile(path, randomBytes(SPEED_FILE_BYTES));
    }

    const rates = [];
    const lines = { A: [], B: [] };
    const keepLine = (device, message) => {
        lines[device].push(message.text().replace(/%c/g, '').replace(/color: [^;]+; font-weight: 600/g, '').trim());
    };
    const keepFirst = message => keepLine('A', message);
    const keepSecond = message => keepLine('B', message);
    first.page.on('console', keepFirst);
    second.page.on('console', keepSecond);
    const takeRate = message => {
        const match = /\(\d+(?:\.\d+)?%\) ([\d.]+) (B|KiB|MiB|GiB)\/s/.exec(message.text());
        if (match) {
            const scale = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }[match[2]];
            rates.push(Number.parseFloat(match[1]) * scale / 1e6);
        }
    };

    // --speed-receiver-cpu=<rate> slows B's main thread that many times, as a phone's is slower than a computer's.
    const cpuArgument = process.argv.find(argument => argument.startsWith('--speed-receiver-cpu='));
    const cpuRate = Number(cpuArgument?.split('=')[1] ?? 1);
    if (cpuRate > 1) {
        const session = await second.context.newCDPSession(second.page);
        await session.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
    }

    try {
        const slow = cpuRate > 1 ? `, B's CPU ${cpuRate}× slower` : '';
        const seconds = SPEED_SAMPLE_MS / 1000;
        const step = `speed: A sends ${basename(path)}${slow}, B accepts, and A's rate is read for ${seconds} s`;
        await stepAsync(step, async () => {
            first.page.on('console', takeRate);
            await first.page.locator('input[data-picker="files"]').setInputFiles(path);
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            await new Promise(resolve => setTimeout(resolve, SPEED_SAMPLE_MS));
            first.page.off('console', takeRate);
            const steady = rates.slice(SPEED_WARMUP_LINES);
            if (steady.length === 0) {
                const tail = device => lines[device].slice(-12)
                    .map(line => `  ${device} ${line.slice(0, 160)}`)
                    .join('\n');
                const logged = `${tail('A')}\n${tail('B')}`;
                throw new Error(`no rate lines after ${rates.length} warm-up lines; the devices logged:\n${logged}`);
            }

            const sorted = [...steady].sort((left, right) => left - right);
            const median = sorted[Math.floor(sorted.length / 2)];
            const range = `${sorted[0].toFixed(1)}–${sorted.at(-1).toFixed(1)}`;
            // A page's ack time on A and its save time on B, typical and slowest 5%.
            const timings = (device, pattern) => {
                const values = lines[device].map(line => pattern.exec(line)?.[1]).filter(Boolean).map(Number)
                    .sort((left, right) => left - right);

                return values.length === 0
                    ? 'none'
                    : `${values[Math.floor(values.length / 2)]}/${values[Math.floor(values.length * 0.95)]} ms`;
            };
            const ack = timings('A', /page \d+\/\d+ ack (\d+) ms/);
            const saved = timings('B', /page \d+\/\d+ saved (\d+) ms/);

            return `median ${median.toFixed(1)} MB/s over ${steady.length} s (range ${range}); `
                + `ack ${ack}, saved ${saved} (median/95%)`;
        }, SPEED_SAMPLE_MS + 2 * STEP_TIMEOUT_MS);
    } finally {
        if (given == null) {
            await rm(path, { force: true });
        }
    }
}

async function mainAsync() {
    if (!process.argv.includes('--no-build')) {
        const build = spawnSync(process.execPath, [join(ROOT_DIRECTORY, 'scripts', 'build.mjs')], { stdio: 'inherit' });
        if (build.status !== 0) {
            throw new Error('build failed');
        }
    }

    const executablePath = findBrowser();
    if (!executablePath) {
        throw new Error('No Chromium found; set CHROME_PATH.');
    }

    const port = await findFreePortAsync();
    const server = await startServerAsync(port);
    const url = `http://127.0.0.1:${port}/`;
    const browser = await chromium.launch({ executablePath, headless: true });

    try {
        // ?debug=1 logs each page's ack and save times, which --speed reads.
        const deviceUrl = process.argv.includes('--speed') ? `${url}?debug=1` : url;
        const first = await openDeviceAsync(browser, deviceUrl);
        const second = await openDeviceAsync(browser, deviceUrl);

        const homeStep = 'both devices open Home at 1280 px: the header, who they are, and the sidebar beside a pane '
            + 'with Pair with a code';
        await stepAsync(homeStep, async () => {
            for (const device of [first, second]) {
                await device.page.locator('[data-screen="home"]').first().waitFor();
                const layout = await device.page.evaluate(() => {
                    // On screen, inside the window.
                    const isShown = selector => {
                        const box = document.querySelector(selector)?.getBoundingClientRect();

                        return box != null && box.width > 0 && box.left >= 0 && box.right <= window.innerWidth;
                    };

                    return {
                        split: document.querySelector('[data-role="app"]')?.dataset.split,
                        header: ['[data-role="home"]', '[data-role="history-toggle"]', '[data-role="settings"]']
                            .every(isShown),
                        side: isShown('.home-panel'),
                        identity: isShown('.me [data-action="rename"]'),
                        pane: isShown('.home-pane [data-action="show-code"]'),
                        link: isShown('[data-action="pair-with-code"]'),
                        actionBar: document.querySelector('.action-bar') != null,
                        pill: document.querySelector('.peer-pill') != null,
                    };
                });
                const expected = {
                    split: 'true',
                    header: true,
                    side: true,
                    identity: true,
                    pane: true,
                    link: false,
                    actionBar: false,
                    pill: false,
                };
                if (JSON.stringify(layout) !== JSON.stringify(expected)) {
                    throw new Error(JSON.stringify(layout));
                }
            }
        });

        // Codes carry local addresses (SP-03), so steps report their length only.
        let offer = '';
        await stepAsync('device A shows its code (Step 1 of 2) and Copy code copies the bare code', async () => {
            await first.page.locator('.home-pane [data-action="show-code"]').click();
            await first.page.locator('[data-screen="offer"] .qr-figure[data-kind="offer"] .qr-code svg').waitFor();
            const step = await stepTextAsync(first.page, 'offer');
            if (step !== 'Step 1 of 2') {
                throw new Error(`the step reads "${step}"`);
            }

            offer = await copyCodeAsync(first.page, 'offer');

            return `${offer.length} characters`;
        });

        let reply = '';
        await stepAsync('device B pastes the code and shows its reply (Step 2 of 2)', async () => {
            await pasteCodeAsync(second.page, 'home', offer);
            await second.page.locator('[data-screen="answer"] .qr-figure[data-kind="reply"] .qr-code svg').waitFor();
            const step = await stepTextAsync(second.page, 'answer');
            if (step !== 'Step 2 of 2') {
                throw new Error(`the step reads "${step}"`);
            }

            reply = await copyCodeAsync(second.page, 'reply');
            if (reply === offer) {
                throw new Error('the reply is the offer');
            }

            return `${reply.length} characters`;
        });

        await stepAsync('device A pastes the reply and both connect with the same check code', async () => {
            await pasteCodeAsync(first.page, 'offer', reply);
            const firstCode = first.page.locator('.check-code-value').first();
            const secondCode = second.page.locator('.check-code-value').first();
            await firstCode.waitFor();
            await secondCode.waitFor();
            const codes = [await firstCode.innerText(), await secondCode.innerText()];
            if (codes[0] !== codes[1] || !/^[A-Z2-7]{4}$/.test(codes[0])) {
                throw new Error(`check codes differ: ${codes.join(' vs ')}`);
            }

            return codes[0];
        });

        if (process.argv.includes('--speed')) {
            await measureSpeedAsync(first, second);

            return;
        }

        const sendStep = `A sends a ${FILE_SIZE} byte file, listed as sent; B accepts it, sees New, selects it `
            + 'in its list, and Download ZIP (1) gets ether_yyyyMMdd_HHmm.zip with the same bytes, '
            + 'after which New is gone';
        await stepAsync(sendStep, async () => {
            const content = randomBytes(FILE_SIZE);
            await first.page.locator('input[data-picker="files"]').setInputFiles({
                name: 'ether-check.bin',
                mimeType: 'application/octet-stream',
                buffer: content,
            });
            // Ask before receiving is on by default (SP-07), so B accepts first in the receive dialog: its primary
            // button is Accept, or Accept all when a batch is bigger than the free space.
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            // A's one list shows the file as sent, beside anything it received.
            await filesOf(first.page).locator('.file-row[data-direction="out"]', { hasText: 'ether-check.bin' })
                .waitFor({ timeout: STEP_TIMEOUT_MS });
            // Nothing downloads by itself: B picks the file in its list and taps Download ZIP (1).
            const received = filesOf(second.page);
            // The list shows files while they arrive too; this one is ready once it is Not downloaded yet,
            // the plain end that the row leaves unsaid and names only for screen readers.
            await received
                .locator('.file-row[data-direction="in"][data-state="done"]', { hasText: 'ether-check.bin' })
                .locator('.file-open[aria-label*="Not downloaded yet"]')
                .waitFor({ timeout: STEP_TIMEOUT_MS });
            const downloadNew = received.locator('[data-action="download-new"]');
            const newLabel = ((await downloadNew.getAttribute('aria-label')) ?? '').trim();
            if (newLabel !== 'Download new files') {
                throw new Error(`the toolbar's New reads "${newLabel}"`);
            }

            await received.locator('[data-action="select"]').click();
            await received.locator('.file-row[data-direction="in"]', { hasText: 'ether-check.bin' })
                .locator('.file-check-box')
                .check();
            const zipButton = received.locator('.selection-bar [data-action="download-zip"]');
            // "ZIP (1)" on screen, "Download ZIP (1)" for screen readers.
            const zipLabel = ((await zipButton.getAttribute('aria-label')) ?? '').trim();
            if (zipLabel !== 'Download ZIP (1)') {
                throw new Error(`the selection bar reads "${zipLabel}"`);
            }

            const download = second.page.waitForEvent('download', { timeout: STEP_TIMEOUT_MS });
            await zipButton.click();
            const zip = await download;
            // ether_yyyyMMdd_HHmm.zip, with no device name in it.
            if (!/^ether_\d{8}_\d{4}\.zip$/.test(zip.suggestedFilename())) {
                throw new Error(`downloaded ${zip.suggestedFilename()}, not ether_yyyyMMdd_HHmm.zip`);
            }

            const path = join(tmpdir(), `ether-check-${Date.now()}.zip`);
            await zip.saveAs(path);
            // Downloaded, the file is no longer new.
            await downloadNew.waitFor({ state: 'hidden', timeout: STEP_TIMEOUT_MS });
            const entries = readZipEntries(await readFile(path));
            const entry = entries.find(item => item.name.endsWith('ether-check.bin'));
            if (!entry) {
                throw new Error(`the ZIP holds ${entries.map(item => item.name).join(', ') || 'nothing'}`);
            }

            const expected = createHash('sha256').update(content).digest('hex');
            const actual = createHash('sha256').update(entry.data).digest('hex');
            if (actual !== expected) {
                throw new Error(`ether-check.bin in the ZIP has sha256 ${actual.slice(0, 12)}, expected ${expected.slice(0, 12)}`);
            }

            return `${zip.suggestedFilename()} holds ${entry.name}, sha256 ${actual.slice(0, 12)}…`;
        });

        const sharedFiles = [
            { name: 'shared photo α.jpg', mimeType: 'image/jpeg', buffer: randomBytes(SHARED_FILE_SIZE) },
            { name: 'shared-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Shared into Ether.\n') },
        ];
        const sharer = await first.context.newPage();
        const shareStep = 'a second window posts two files to the share address: it says they wait in the open window, '
            + 'and connected A asks to send them';
        await stepAsync(shareStep, async () => {
            await first.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
            await postShareAsync(sharer, url, sharedFiles);
            const heading = (await sharer.locator('.startup-title').innerText()).trim();
            if (heading !== 'The shared files are in the other Ether window') {
                throw new Error(`the second window reads "${heading}"`);
            }

            const prompt = first.page.locator('[role="dialog"][data-prompt="shared"]');
            await prompt.waitFor();
            const title = (await prompt.locator('.dialog-title').innerText()).trim();
            if (!/^Send 2 shared files to .+\?$/.test(title)) {
                throw new Error(`the question reads "${title}"`);
            }

            const stored = await countStoredSharesAsync(first.page);
            if (stored !== 2) {
                throw new Error(`the inbox holds ${stored} files`);
            }

            return title;
        });

        const sendSharedStep = 'Send moves the shared files to B with the same bytes and names, '
            + 'and A’s stored copies go once the batch has ended';
        await stepAsync(sendSharedStep, async () => {
            await first.page.locator('[role="dialog"][data-prompt="shared"] [data-answer="send"]').click();
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            const entries = await downloadReceivedZipAsync(second.page, sharedFiles.map(file => file.name));
            for (const file of sharedFiles) {
                const entry = entries.find(item => item.name.endsWith(file.name));
                if (!entry || sha256(entry.data) !== sha256(file.buffer)) {
                    const problem = entry ? 'different' : 'missing';
                    throw new Error(`${file.name} is ${problem} in the ZIP of ${entries.length}`);
                }
            }

            await waitForAsync(() => countStoredSharesAsync(first.page), count => count === 0, 'A’s stored copies');
            await sharer.close();

            return `${entries.length} files in the ZIP, the inbox is empty`;
        });

        const opener = await first.context.newPage();
        const openerErrors = [];
        opener.on('pageerror', error => openerErrors.push(error.message));
        const openedFile = { name: 'opened scan.pdf', mimeType: 'application/pdf', buffer: randomBytes(65_536) };
        const openStep = 'a second window opened with a file (Open with Ether) says it waits in the open window, '
            + 'connected A asks to send it, and Send moves it to B';
        await stepAsync(openStep, async () => {
            await openWithEtherAsync(opener, url, [openedFile]);
            const heading = opener.locator('.startup-title');
            await heading.waitFor();
            const headingText = (await heading.innerText()).trim();
            if (headingText !== 'The shared files are in the other Ether window') {
                throw new Error(`the second window reads "${headingText}"`);
            }

            if (new URL(opener.url()).search !== '') {
                throw new Error(`the second window's address kept ${new URL(opener.url()).search}`);
            }

            const prompt = first.page.locator('[role="dialog"][data-prompt="shared"]');
            await prompt.waitFor();
            const title = (await prompt.locator('.dialog-title').innerText()).trim();
            if (!/^Send 1 shared file to .+\?$/.test(title)) {
                throw new Error(`the question reads "${title}"`);
            }

            await prompt.locator('[data-answer="send"]').click();
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            const entries = await downloadReceivedZipAsync(second.page, [openedFile.name]);
            const entry = entries.find(item => item.name.endsWith(openedFile.name));
            if (!entry || sha256(entry.data) !== sha256(openedFile.buffer)) {
                const problem = entry ? 'different' : 'missing';
                throw new Error(`${openedFile.name} is ${problem} in the ZIP of ${entries.length}`);
            }

            await waitForAsync(() => countStoredSharesAsync(first.page), count => count === 0, 'A’s copy');
            await opener.close();
            if (openerErrors.length > 0) {
                throw new Error(openerErrors.join(' | '));
            }

            return title;
        });

        const viewerStep = 'A sends a text file and a password-protected PDF; B opens the text as text, '
            + 'and the PDF after a wrong password and the right one, with nothing the page\'s policy blocks';
        await stepAsync(viewerStep, async () => {
            const text = 'Καλημέρα από το Ether.\n<b>Shown as its source</b>\n';
            const lockedPdf = Buffer.from(buildPdf({ pages: 2, password: 'secret' }));
            await first.page.locator('input[data-picker="files"]').setInputFiles([
                { name: 'ether-check.txt', mimeType: 'text/plain', buffer: Buffer.from(text) },
                { name: 'ether-check.pdf', mimeType: 'application/pdf', buffer: lockedPdf },
            ]);
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            const received = filesOf(second.page);
            const selectToggle = received.locator('[data-action="select"]');
            if ((await selectToggle.getAttribute('aria-pressed')) === 'true') {
                await selectToggle.click();
            }

            const openAsync = async name => {
                await received.locator('.file-row[data-state="done"]', { hasText: name }).locator('.file-open')
                    .click({ timeout: STEP_TIMEOUT_MS });
                await second.page.locator('.files-details [data-action="view"]').click();
                await second.page.locator('.viewer').waitFor();
            };
            const closeAsync = async () => {
                await second.page.keyboard.press('Escape');
                await second.page.locator('.viewer').waitFor({ state: 'detached' });
            };

            await openAsync('ether-check.txt');
            const shown = await second.page.locator('.viewer .text-document').evaluate(element => element.textContent);
            if (shown !== text) {
                throw new Error(`the text reads "${shown}"`);
            }

            await closeAsync();
            await openAsync('ether-check.pdf');
            const stage = second.page.locator('.viewer-stage');
            await stage.locator('.password-prompt-input').fill('wrong');
            await stage.locator('[data-action="password-open"]').click();
            await stage.locator('.password-prompt[data-reason="incorrect"]').waitFor();
            await stage.locator('.password-prompt-input').fill('secret');
            await stage.locator('[data-action="password-open"]').click();
            await stage.locator('.pdf-page[data-state="drawn"]').first().waitFor();
            const pages = await stage.locator('.pdf-page').count();
            await closeAsync();
            const violations = await second.page.evaluate(() => globalThis.cspViolations ?? []);
            if (pages !== 2 || violations.length > 0) {
                throw new Error(`${pages} pages; policy violations: ${violations.join(', ') || 'none'}`);
            }

            return `${pages} PDF pages drawn`;
        });

        const markupStep = 'A sends a Markdown file and a web page; B opens each on its formatted Preview, with no '
            + 'script run and nothing loaded from the web, and Raw shows its source, with nothing the policy blocks';
        await stepAsync(markupStep, async () => {
            // Long enough to scroll, so the page must grow with its text.
            const lines = Array.from({ length: 60 }, (_, index) => `- Line ${index + 1}, long enough to wrap.\n`).join('');
            const markdown = `# Ether check\n\n| Item | Count |\n| --- | ---: |\n| Socks | 3 |\n\n- [x] Packed\n\n${lines}`;
            const page = '<!doctype html><html><head><title>Check page</title><style>h1 { color: red }</style>'
                + '<link rel="stylesheet" href="https://example.com/page.css">'
                + '<script>window.etherPageRan = true</script></head><body><h1>Ether page</h1>'
                + '<p onclick="window.etherPageRan = true" style="color: red">Καλημέρα από τη σελίδα.</p>'
                + '<img src="https://example.com/remote.png" onerror="window.etherPageRan = true">'
                + '<a href="https://example.com/">Web</a> <a href="other.html">Relative</a></body></html>';
            await first.page.locator('input[data-picker="files"]').setInputFiles([
                { name: 'ether-check.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown) },
                { name: 'ether-check.html', mimeType: 'text/html', buffer: Buffer.from(page) },
            ]);
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            const received = filesOf(second.page);
            // Every request that leaves the app's own origin while the files show.
            const remote = [];
            const onRequest = request => {
                const target = new URL(request.url());
                if (/^https?:$/.test(target.protocol) && target.origin !== new URL(url).origin) {
                    remote.push(request.url());
                }
            };
            second.page.on('request', onRequest);
            const stage = second.page.locator('.viewer-stage');
            const openAsync = async name => {
                await received.locator(`.file-row[data-state="done"] .file-open[title="${name}"]`)
                    .click({ timeout: STEP_TIMEOUT_MS });
                await second.page.locator('.files-details [data-action="view"]').click();
                await stage.locator('.markup-preview .word-page').waitFor();
            };
            const rawAsync = async () => {
                await stage.locator('.markup-modes [data-mode="raw"]').click();
                const pressed = await stage.locator('.markup-modes [aria-pressed="true"]').innerText();
                const text = await stage.locator('.text-document').evaluate(element => element.textContent);

                return { pressed, text };
            };
            const closeAsync = async () => {
                await second.page.keyboard.press('Escape');
                await second.page.locator('.viewer').waitFor({ state: 'detached' });
            };

            await openAsync('ether-check.md');
            const markdownPreview = await stage.evaluate(element => ({
                pressed: element.querySelector('.markup-modes [aria-pressed="true"]')?.textContent ?? '',
                heading: element.querySelector('.word-page h1')?.textContent ?? '',
                cells: [...element.querySelectorAll('.word-page td')].map(cell => cell.textContent).join(','),
                ticked: element.querySelectorAll('.word-page input[type="checkbox"]:checked').length,
            }));
            const pageGrows = await stage.evaluate(element => {
                const page = element.querySelector('.word-page');

                return page != null && page.getBoundingClientRect().height >= page.scrollHeight - 1;
            });
            if (!pageGrows) {
                throw new Error('the Markdown preview\'s page is shorter than its text, which runs past its edge');
            }

            const markdownRaw = await rawAsync();
            await closeAsync();
            await openAsync('ether-check.html');
            const pagePreview = await stage.locator('.word-page').evaluate(element => ({
                heading: element.querySelector('h1')?.textContent ?? '',
                text: element.querySelector('p')?.textContent ?? '',
                run: element.querySelectorAll('script, style, [onclick], [onerror]').length,
                pictures: element.querySelectorAll('img').length,
                placeholders: element.querySelectorAll('.document-picture').length,
                web: element.querySelector('a[href^="https:"]')?.getAttribute('rel') ?? '',
                links: element.querySelectorAll('a[href]').length,
            }));
            const pageRaw = await rawAsync();
            await closeAsync();
            second.page.off('request', onRequest);
            const ran = await second.page.evaluate(() => globalThis.etherPageRan === true);
            const violations = await second.page.evaluate(() => globalThis.cspViolations ?? []);
            const expected = {
                markdownPreview: { pressed: 'Preview', heading: 'Ether check', cells: 'Socks,3', ticked: 1 },
                markdownRaw: { pressed: 'Raw', text: markdown },
                pagePreview: {
                    heading: 'Ether page',
                    text: 'Καλημέρα από τη σελίδα.',
                    run: 0,
                    pictures: 0,
                    placeholders: 1,
                    web: 'noopener noreferrer',
                    links: 1,
                },
                pageRaw: { pressed: 'Raw', text: page },
            };
            const shown = { markdownPreview, markdownRaw, pagePreview, pageRaw };
            const isShown = JSON.stringify(shown) === JSON.stringify(expected);
            if (!isShown || ran || remote.length > 0 || violations.length > 0) {
                throw new Error(`${JSON.stringify(shown)}; ran: ${ran}; remote: ${remote.join(', ') || 'none'}; `
                    + `policy violations: ${violations.join(', ') || 'none'}`);
            }

            return 'a heading and a table from the Markdown, the page\'s text without its script, and both sources';
        });

        // Phones and cameras write .mov; Chrome plays the H.264 ones but answers canPlayType for MP4 only.
        const movieStep = 'A sends a QuickTime .mov with H.264 video; B plays it in its details and in the viewer';
        await stepAsync(movieStep, async () => {
            const movie = await recordQuickTimeAsync(first.page);
            if (movie == null) {
                return 'skipped: this browser records no H.264 to make the file from';
            }

            await first.page.locator('input[data-picker="files"]').setInputFiles([
                { name: 'IMG_2231.MOV', mimeType: 'video/quicktime', buffer: movie },
            ]);
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            await second.page.locator('.files-panel .file-row[data-state="done"] .file-open[title="IMG_2231.MOV"]')
                .click({ timeout: STEP_TIMEOUT_MS });
            // A frame decoded (HAVE_CURRENT_DATA) is what playing needs; headless Chromium may not run the clock.
            const sizeOnceDecodedAsync = async selector => {
                await second.page.locator(selector).waitFor();
                await second.page.waitForFunction(found => (document.querySelector(found)?.readyState ?? 0) >= 2, selector);

                return second.page.locator(selector).evaluate(element => `${element.videoWidth}×${element.videoHeight}`);
            };

            // The details sheet's Play sits over its full-size button, as on the page.
            await second.page.locator('.files-details [data-action="play"]').click();
            const inDetails = await sizeOnceDecodedAsync('.files-details .files-details-video');
            // The whole player stays inside the preview, so the controls Chrome draws along its bottom show.
            const isInside = await second.page.evaluate(() => {
                const video = document.querySelector('.files-details .files-details-video')?.getBoundingClientRect();
                const box = document.querySelector('.files-details .files-details-preview')?.getBoundingClientRect();

                return video != null && box != null && video.top >= box.top - 1 && video.bottom <= box.bottom + 1;
            });
            if (!isInside) {
                throw new Error('the video in Details is taller than its box, so its controls are cut off');
            }

            await second.page.keyboard.press('Escape');
            await second.page.locator('.files-details').waitFor({ state: 'detached' });
            await second.page.locator('.files-panel .file-row[data-state="done"] .file-open[title="IMG_2231.MOV"]')
                .click({ timeout: STEP_TIMEOUT_MS });
            await second.page.locator('.files-details [data-action="view"]').click({ position: { x: 8, y: 8 } });
            const inViewer = await sizeOnceDecodedAsync('.viewer .viewer-video');
            await second.page.keyboard.press('Escape');
            await second.page.locator('.viewer').waitFor({ state: 'detached' });

            return `plays at ${inDetails} in its details and ${inViewer} in the viewer`;
        });

        const photoStep = 'A sends a tall photo; B shows all of it, scaled to fit, in Details and in the viewer';
        await stepAsync(photoStep, async () => {
            const photo = Buffer.from(await first.page.evaluate(async () => {
                const canvas = document.createElement('canvas');
                canvas.width = 900;
                canvas.height = 2400;
                const drawing = canvas.getContext('2d');
                drawing.fillStyle = '#2f7d6d';
                drawing.fillRect(0, 0, canvas.width, canvas.height);
                const blob = await new Promise(resolve => {
                    canvas.toBlob(resolve, 'image/png');
                });

                return [...new Uint8Array(await blob.arrayBuffer())];
            }));
            await first.page.locator('input[data-picker="files"]').setInputFiles([
                { name: 'tall.png', mimeType: 'image/png', buffer: photo },
            ]);
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            await second.page.locator('.files-panel .file-row[data-state="done"] .file-open[title="tall.png"]')
                .click({ timeout: STEP_TIMEOUT_MS });
            // A picture fits when its box lies within the box it is shown in.
            const isInsideAsync = (picture, box) => second.page.evaluate(([pictureSelector, boxSelector]) => {
                const inner = document.querySelector(pictureSelector)?.getBoundingClientRect();
                const outer = document.querySelector(boxSelector)?.getBoundingClientRect();

                return inner != null && outer != null && inner.height > 0
                    && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
            }, [picture, box]);
            const hasThumbnail = await second.page.locator('.files-details .files-details-thumb')
                .waitFor({ timeout: 10_000 }).then(() => true, () => false);
            const inDetails = hasThumbnail
                ? await isInsideAsync('.files-details .files-details-thumb', '.files-details .files-details-preview')
                : true;
            await second.page.locator('.files-details [data-action="view"]').click();
            await second.page.waitForFunction(() => {
                const image = document.querySelector('.viewer .viewer-image');

                return image instanceof HTMLImageElement && image.complete && image.naturalHeight > 0;
            });
            const inViewer = await isInsideAsync('.viewer .viewer-image', '.viewer .viewer-stage');
            await second.page.keyboard.press('Escape');
            await second.page.locator('.viewer').waitFor({ state: 'detached' });
            if (!inDetails || !inViewer) {
                throw new Error(`the photo runs past its box in ${inDetails ? 'the viewer' : 'Details'}`);
            }

            return hasThumbnail ? 'fits in Details and in the viewer' : 'fits in the viewer (no thumbnail to check)';
        });

        const office = await buildOfficeFilesAsync();
        await stepAsync('A sends Word documents and Excel workbooks, locked ones too, and B\'s Details offers Open '
            + 'for each', async () => {
            await first.page.locator('input[data-picker="files"]').setInputFiles(office.files.map(file => ({
                name: file.name,
                mimeType: file.mimeType,
                buffer: Buffer.from(file.bytes),
            })));
            await second.page.locator('[role="dialog"][data-prompt="receive"] .button-primary').first()
                .click({ timeout: STEP_TIMEOUT_MS });
            const received = filesOf(second.page);
            for (const file of office.files) {
                await received.locator(`.file-row[data-state="done"] .file-open[title="${file.name}"]`)
                    .click({ timeout: STEP_TIMEOUT_MS });
                await second.page.locator('.files-details [data-action="view"][data-opens="document"]').waitFor();
                await second.page.keyboard.press('Escape');
                await second.page.locator('.files-details').waitFor({ state: 'detached' });
            }

            return `${office.files.length} files`;
        });

        // By its whole name, as ether-check.xls is part of ether-check.xlsx.
        const openDocumentAsync = async name => {
            const received = filesOf(second.page);
            await received.locator(`.file-row[data-state="done"] .file-open[title="${name}"]`)
                .click({ timeout: STEP_TIMEOUT_MS });
            await second.page.locator('.files-details [data-action="view"]').click();
            await second.page.locator('.viewer').waitFor();

            return second.page.locator('.viewer-stage');
        };
        const closeDocumentAsync = async () => {
            await second.page.keyboard.press('Escape');
            await second.page.locator('.viewer').waitFor({ state: 'detached' });
        };
        const unlockAsync = async stage => {
            await stage.locator('.password-prompt-input').fill('wrong');
            await stage.locator('[data-action="password-open"]').click();
            await stage.locator('.password-prompt[data-reason="incorrect"]').waitFor();
            await stage.locator('.password-prompt-input').fill(office.password);
            await stage.locator('[data-action="password-open"]').click();
        };
        const textOfAsync = async (stage, selector) => {
            const element = stage.locator(selector).first();
            await element.waitFor();

            return element.evaluate(node => node.textContent ?? '');
        };

        const wordStep = 'B opens the DOCX and the .doc as they are, and the locked ones after a wrong password and '
            + 'the right one; the DOCX\'s picture, link and text show and nothing in it runs';
        await stepAsync(wordStep, async () => {
            let stage = await openDocumentAsync('ether-check.docx');
            const docx = await stage.locator('.word-page').evaluate(page => ({
                text: page.textContent ?? '',
                picture: page.querySelector('img')?.getAttribute('src')?.slice(0, 22) ?? '',
                link: page.querySelector('a[href^="https:"]')?.getAttribute('target') ?? '',
                scripts: page.querySelectorAll('script').length,
            }));
            await closeDocumentAsync();
            const expected = { picture: 'data:image/bmp;base64,', link: '_blank', scripts: 0 };
            const isDocxShown = docx.text.includes('Καλημέρα από το Ether') && docx.text.includes('<script>')
                && JSON.stringify({ ...docx, text: undefined }) === JSON.stringify(expected);
            if (!isDocxShown) {
                throw new Error(`the DOCX shows ${JSON.stringify(docx)}`);
            }

            stage = await openDocumentAsync('ether-locked.docx');
            await unlockAsync(stage);
            const lockedDocx = await textOfAsync(stage, '.word-page .document-title');
            await closeDocumentAsync();
            stage = await openDocumentAsync('ether-check.doc');
            const doc = await textOfAsync(stage, '.word-page');
            await closeDocumentAsync();
            stage = await openDocumentAsync('ether-locked.doc');
            await unlockAsync(stage);
            const lockedDoc = await textOfAsync(stage, '.word-page');
            await closeDocumentAsync();
            const violations = await second.page.evaluate(() => globalThis.cspViolations ?? []);
            const isShown = lockedDocx === 'Locked report' && doc.includes('Quarterly letter')
                && lockedDoc.includes('Quarterly letter');
            if (!isShown || violations.length > 0) {
                throw new Error(`"${lockedDocx}", "${doc.slice(0, 40)}", "${lockedDoc.slice(0, 40)}"; `
                    + `policy violations: ${violations.join(', ') || 'none'}`);
            }

            return 'four Word files shown';
        });

        const excelStep = 'B opens the two-sheet XLSX on either sheet and the .xls as they are, and the locked ones '
            + 'after a wrong password and the right one';
        await stepAsync(excelStep, async () => {
            let stage = await openDocumentAsync('ether-check.xlsx');
            await stage.locator('.workbook-sheet-button').first().waitFor();
            const sheets = await stage.locator('.workbook-sheet-button').allTextContents();
            await stage.locator('.workbook-sheet-button', { hasText: 'Months' }).click();
            const months = await textOfAsync(stage, '.workbook-table tbody');
            await closeDocumentAsync();
            stage = await openDocumentAsync('ether-locked.xlsx');
            await unlockAsync(stage);
            const lockedXlsx = await textOfAsync(stage, '.workbook-table tbody');
            await closeDocumentAsync();
            stage = await openDocumentAsync('ether-check.xls');
            const xls = await textOfAsync(stage, '.workbook-table tbody');
            await closeDocumentAsync();
            stage = await openDocumentAsync('ether-locked.xls');
            await unlockAsync(stage);
            const lockedXls = await textOfAsync(stage, '.workbook-table tbody');
            await closeDocumentAsync();
            const violations = await second.page.evaluate(() => globalThis.cspViolations ?? []);
            const isShown = sheets.join(',') === 'Sales,Months' && months.includes('Column 20')
                && lockedXlsx.includes('Opened with its password') && xls.includes('Τσάι του βουνού')
                && lockedXls.includes('Old and locked');
            if (!isShown || violations.length > 0) {
                throw new Error(`sheets ${sheets.join(',')}; "${lockedXlsx.slice(0, 40)}", "${xls.slice(0, 40)}", `
                    + `"${lockedXls.slice(0, 40)}"; policy violations: ${violations.join(', ') || 'none'}`);
            }

            return 'four Excel files shown';
        });

        await stepAsync('no page errors on either device', async () => {
            const errors = [...first.errors, ...second.errors];
            if (errors.length > 0) {
                throw new Error(errors.join(' | '));
            }
        });

        await first.context.close();
        await second.context.close();

        const waitingStep = 'files posted with no Ether page open wait on Home, count as used storage, '
            + 'and Discard deletes them';
        await stepAsync(waitingStep, async () => {
            const device = await openDeviceAsync(browser, url);
            await device.page.locator('[data-screen="home"]').first().waitFor();
            await device.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
            const usedBefore = await device.page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
            // Leaving the app closes its only page, as on a phone whose share sheet starts the installed app.
            await device.page.goto('about:blank');
            await postShareAsync(device.page, url, [
                { name: 'holiday.mov', mimeType: 'video/quicktime', buffer: randomBytes(SHARED_FILE_SIZE) },
            ]);
            const card = device.page.locator('.home-panel .shared-files');
            await card.waitFor();
            const text = (await card.locator('.prompt-text').innerText()).trim();
            if (text !== '1 file ready to send. Connect to a device to send it.') {
                throw new Error(`the card reads "${text}"`);
            }

            const address = new URL(device.page.url());
            if (address.search !== '' || address.pathname !== new URL(url).pathname) {
                throw new Error(`the address stayed ${address.pathname}${address.search}`);
            }

            const usedWith = await device.page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
            if (usedWith - usedBefore < SHARED_FILE_SIZE) {
                const growth = usedWith - usedBefore;
                throw new Error(`storage use grew by ${growth} bytes for a ${SHARED_FILE_SIZE} byte file`);
            }

            await card.locator('[data-action="discard-shared"]').click();
            await card.waitFor({ state: 'hidden' });
            const left = await countStoredSharesAsync(device.page);
            if (left !== 0) {
                throw new Error(`${left} files are still stored after Discard`);
            }

            const errors = [...device.errors];
            await device.context.close();
            if (errors.length > 0) {
                throw new Error(errors.join(' | '));
            }

            return `${text} (+${usedWith - usedBefore} bytes used)`;
        });

        await stepAsync('a dark system starts dark, with the pending flag cleared', async () => {
            const dark = await openDeviceAsync(browser, url, 'dark');
            await dark.page.locator('[data-screen="home"]').first().waitFor();
            const state = await dark.page.evaluate(() => ({
                theme: document.documentElement.dataset.theme,
                isPending: document.documentElement.hasAttribute('data-theme-pending'),
            }));
            await dark.context.close();
            if (state.theme !== 'dark' || state.isPending) {
                throw new Error(JSON.stringify(state));
            }

            return 'data-theme="dark"';
        });
    } finally {
        await browser.close();
        server.kill();
    }
}

try {
    await mainAsync();
} catch {
    // Reported by the failing step, or below when nothing ran.
}

const failed = results.filter(result => !result.isPassed).length;
const passed = results.length - failed;
process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 && passed > 0 ? 0 : 1);
