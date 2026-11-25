// The open-source packages the site ships, as the build lists them in licenses.json beside the page
// (scripts/thirdPartyNotices.mjs). The list is read when the licenses sheet opens, from the app's own origin;
// the service worker precaches it, so it opens offline too.

export interface LicenseEntry {
    readonly name: string;
    readonly version: string;
    readonly license: string;
    readonly text: string;
}

export const LICENSES_URL = 'licenses.json';
// The same notices as plain text.
export const LICENSES_TEXT_URL = 'licenses.txt';

function isEntry(value: unknown): value is LicenseEntry {
    if (value == null || typeof value !== 'object') {
        return false;
    }

    const entry = value as Record<string, unknown>;

    return ['name', 'version', 'license', 'text'].every(field => typeof entry[field] === 'string');
}

// The entries of a parsed licenses.json; throws for anything but { packages: [{ name, version, license, text }] }.
export function parseLicenses(data: unknown): LicenseEntry[] {
    const packages = (data as { packages?: unknown } | null)?.packages;
    if (!Array.isArray(packages) || !packages.every(isEntry)) {
        throw new Error('licenses.json does not list packages');
    }

    return packages.map(({ name, version, license, text }) => ({ name, version, license, text }));
}

export async function fetchLicensesAsync(fetcher: typeof fetch = fetch): Promise<LicenseEntry[]> {
    const response = await fetcher(LICENSES_URL);
    if (!response.ok) {
        throw new Error(`licenses.json answered ${response.status}`);
    }

    return parseLicenses(await response.json());
}
