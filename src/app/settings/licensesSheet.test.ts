import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../core/logger.js';
import { createMemorySink } from '../../core/logSinks.js';
import { createDialogs } from '../dialogs.js';
import type { Dialogs } from '../dialogs.js';
import { t } from '../localization/translations.js';
import { createFakeAdminClient } from '../testing/adminFakes.js';
import { fetchLicensesAsync, LICENSES_URL, parseLicenses } from './licenses.js';
import type { LicenseEntry } from './licenses.js';
import { licensesIntro, openLicensesSheet } from './licensesSheet.js';
import { createSettingsSheet } from './settingsSheet.js';

// The Open-source licenses sheet: every package the build ships, its licence and, on demand, its full text.

const ENTRIES: readonly LicenseEntry[] = Object.freeze([
    { name: 'exifr', version: '7.1.3', license: 'MIT', text: 'MIT License\n\nCopyright (c) 2020 Mike Kovařík' },
    { name: 'pdfjs-dist', version: '6.5.438', license: 'Apache-2.0', text: 'Apache License\nVersion 2.0' },
    { name: 'pdfjs-dist: JBIG2 decoder', version: '6.5.438', license: 'BSD-3-Clause AND Apache-2.0', text: 'PDFium' },
]);

let dialogs: Dialogs | undefined;

const logger = createLogger({ sinks: [createMemorySink(50)] }).logger;

async function settleAsync(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
}

function sheet(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"][data-sheet="licenses"]');
}

function rows(): string[] {
    return [...(sheet()?.querySelectorAll('.licenses-summary') ?? [])]
        .map(summary => [...summary.children].map(part => part.textContent).join(' | '));
}

describe('the Open-source licenses sheet', () => {
    afterEach(() => {
        dialogs?.dispose();
        dialogs = undefined;
        document.body.replaceChildren();
    });

    it('lists every package with its version and licence, its text folded away', async () => {
        // Arrange
        dialogs = createDialogs(document.body);

        // Act
        openLicensesSheet({ dialogs, logger, loadAsync: async () => ENTRIES });
        await settleAsync();

        // Assert
        expect(sheet()?.querySelector('.dialog-title')?.textContent).toBe('Open-source licenses');
        expect(sheet()?.querySelector('.licenses-intro')?.textContent)
            .toBe('Ether ships with these 3 open-source packages. Each one keeps its original license.');
        expect(rows()).toEqual([
            'exifr | 7.1.3 | MIT',
            'pdfjs-dist | 6.5.438 | Apache-2.0',
            'pdfjs-dist: JBIG2 decoder | 6.5.438 | BSD-3-Clause AND Apache-2.0',
        ]);
        expect([...(sheet()?.querySelectorAll('details') ?? [])].some(details => details.open)).toBe(false);
    });

    it('shows a package’s full licence text when its row opens, one row at a time', async () => {
        // Arrange
        dialogs = createDialogs(document.body);
        openLicensesSheet({ dialogs, logger, loadAsync: async () => ENTRIES });
        await settleAsync();
        const details = [...(sheet()?.querySelectorAll('details') ?? [])];

        // Act
        details[0]?.setAttribute('open', '');

        // Assert
        expect(details[0]?.querySelector('.licenses-text')?.textContent).toBe(ENTRIES[0]?.text);
        expect(details.every(item => item.getAttribute('name') === 'license')).toBe(true);
    });

    it('offers the plain-text file when the list can’t be read', async () => {
        // Arrange
        dialogs = createDialogs(document.body);

        // Act
        openLicensesSheet({ dialogs, logger, loadAsync: async () => Promise.reject(new Error('offline')) });
        await settleAsync();
        const link = sheet()?.querySelector<HTMLAnchorElement>('.licenses-fallback');

        // Assert
        expect(sheet()?.querySelector('.licenses-intro')?.textContent).toBe('The licenses could not be loaded.');
        expect(link?.getAttribute('href')).toBe('licenses.txt');
    });

    it('opens over Settings from the line under the version, and closes back to it', async () => {
        // Arrange
        dialogs = createDialogs(document.body);
        const settings = createSettingsSheet({
            client: createFakeAdminClient(),
            dialogs,
            logger,
            buildVersion: '0.1.0+abcd1234',
            loadLicensesAsync: async () => ENTRIES,
        });
        settings.open();
        const button = document.querySelector<HTMLButtonElement>('[data-action="licenses"]');

        // Act
        button?.focus();
        button?.click();
        await settleAsync();
        const opened = rows().length;
        sheet()?.querySelector<HTMLButtonElement>('[data-action="close"]')?.click();

        // Assert
        expect(button?.textContent).toBe('Open-source licenses');
        expect(opened).toBe(3);
        expect(sheet()).toBeNull();
        expect(settings.isOpen).toBe(true);
        expect(document.activeElement).toBe(button);
        settings.close();
    });

    it('words its introduction for one package or many', () => {
        // Act & Assert
        expect(t(licensesIntro(1))).toBe('Ether ships with this open-source package. It keeps its original license.');
        expect(t(licensesIntro(12)))
            .toBe('Ether ships with these 12 open-source packages. Each one keeps its original license.');
    });
});

describe('the licences list', () => {
    it('reads licenses.json from the site, as the build writes it', async () => {
        // Arrange
        const fetcher = vi.fn(async () => new Response(JSON.stringify({ packages: ENTRIES })));

        // Act
        const entries = await fetchLicensesAsync(fetcher as unknown as typeof fetch);

        // Assert
        expect(fetcher).toHaveBeenCalledWith(LICENSES_URL);
        expect(entries).toEqual(ENTRIES);
    });

    it('refuses anything but a list of packages with all four fields', async () => {
        // Act & Assert
        expect(() => parseLicenses({ packages: [{ name: 'a', version: '1' }] })).toThrow();
        expect(() => parseLicenses([])).toThrow();
        expect(() => parseLicenses(null)).toThrow();
        await expect(fetchLicensesAsync((async () => new Response('', { status: 404 })) as unknown as typeof fetch))
            .rejects.toThrow('404');
    });
});
