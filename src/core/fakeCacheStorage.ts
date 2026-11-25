import type { ShareCache, ShareCacheStorage } from './shareInbox.js';

// An in-memory Cache Storage for tests: each entry keeps its body and headers, and every match answers with a
// response of its own, as the browser's cache does.

interface StoredResponse {
    readonly body: Blob;
    readonly headers: Array<[string, string]>;
}

export interface FakeCacheStorage extends ShareCacheStorage {
    readonly names: readonly string[];
    // The addresses stored in a cache, in the order they were put.
    urls(name: string): string[];
    // Makes every later put fail, as a full disk does; undefined puts normally again.
    failPutsWith: Error | undefined;
    // Makes the put with this number fail (1 is the next one), and only that one.
    failPutNumber: number | undefined;
}

export function createFakeCacheStorage(): FakeCacheStorage {
    const stores = new Map<string, Map<string, StoredResponse>>();
    let putCount = 0;

    const createCache = (entries: Map<string, StoredResponse>): ShareCache => ({
        put: async (request, response) => {
            putCount++;
            if (storage.failPutsWith != null) {
                throw storage.failPutsWith;
            }

            if (storage.failPutNumber === putCount) {
                throw new DOMException('Storage full', 'QuotaExceededError');
            }

            const headers: Array<[string, string]> = [];
            response.headers.forEach((value, name) => headers.push([name, value]));
            entries.set(request, { body: await response.blob(), headers });
        },
        match: async request => {
            const stored = entries.get(request);

            return stored == null ? undefined : new Response(stored.body, { headers: stored.headers });
        },
        keys: async () => [...entries.keys()].map(url => ({ url })),
        delete: async request => entries.delete(request),
    });

    const storage: FakeCacheStorage = {
        failPutsWith: undefined,
        failPutNumber: undefined,
        get names() {
            return [...stores.keys()];
        },
        urls: name => [...(stores.get(name)?.keys() ?? [])],
        open: async name => {
            const entries = stores.get(name) ?? new Map<string, StoredResponse>();
            stores.set(name, entries);

            return createCache(entries);
        },
        has: async name => stores.has(name),
        delete: async name => stores.delete(name),
    };

    return storage;
}
