// Files shared into Ether from the system's share sheet wait here until they are sent, discarded or expire.
// The service worker writes them when it takes the share (src/sw/shareTarget.ts); the page lists, reads and
// removes them (src/app/sharing/sharedFiles.ts). They sit in a Cache Storage cache of their own, one entry per
// file: the body is the file, which the browser writes to disk, and the headers hold its name, type, size and dates,
// so listing never reads a body. A cache needs no database upgrade, and the browser counts it in the storage
// estimate that Settings shows.

// Outside the `ether-<build version>` names that the service worker deletes when a version takes over.
export const SHARE_CACHE_NAME = 'ether.shared';

// How a share ended. The service worker says it in the address it redirects to, e.g. `./?share=received`.
export const SHARE_OUTCOME_PARAMETER = 'share';
export const SHARE_OUTCOMES = Object.freeze(['received', 'empty', 'failed'] as const);
export type ShareOutcome = (typeof SHARE_OUTCOMES)[number];

// What the service worker posts to the windows that are open once a share is stored.
export const SHARE_RECEIVED_MESSAGE = 'share-received';
// What a page posts to the service worker once it stored files itself (PK-10), so the worker tells every
// window.
export const SHARE_STORED_MESSAGE = 'share-stored';

const ENTRY_FOLDER = 'shared/';
const HEADER = Object.freeze({
    name: 'x-ether-name',
    type: 'x-ether-type',
    size: 'x-ether-size',
    lastModified: 'x-ether-modified',
    sharedAt: 'x-ether-shared',
    order: 'x-ether-order',
});

export interface SharedFile {
    readonly id: string;
    readonly name: string;
    // The MIME type the sharing app gave, or '' when it gave none.
    readonly type: string;
    readonly size: number;
    readonly lastModified: number;
    // When the service worker took the share.
    readonly sharedAt: number;
}

// The parts of Cache and CacheStorage the inbox uses; the browser's own objects fit, and tests pass fakes.
export interface ShareCache {
    put(request: string, response: Response): Promise<void>;
    match(request: string): Promise<Response | undefined>;
    keys(): Promise<ReadonlyArray<{ readonly url: string }>>;
    delete(request: string): Promise<boolean>;
}

export interface ShareCacheStorage {
    open(name: string): Promise<ShareCache>;
    has(name: string): Promise<boolean>;
    delete(name: string): Promise<boolean>;
}

export interface ShareInboxOptions {
    // Missing on a page that is not a secure context, where nothing can be shared in either.
    readonly caches: ShareCacheStorage | undefined;
    // Entries are addressed under this URL: the service worker's scope.
    readonly baseUrl: string;
    readonly now?: () => number;
    readonly randomId?: () => string;
}

export interface ShareInbox {
    // Stores the files of one share, all of them or none: a share that doesn't fit leaves nothing behind.
    addAsync(files: readonly File[]): Promise<SharedFile[]>;
    // Oldest share first, each share in the order its files came.
    listAsync(): Promise<SharedFile[]>;
    // The stored file, read from disk only as it is sliced; undefined when it is gone.
    readAsync(id: string): Promise<File | undefined>;
    removeAsync(ids: readonly string[]): Promise<void>;
    clearAsync(): Promise<void>;
}

interface StoredEntry {
    readonly file: SharedFile;
    readonly order: number;
    readonly url: string;
}

function toHeaders(file: SharedFile, order: number): Record<string, string> {
    return {
        'content-type': file.type.length > 0 ? file.type : 'application/octet-stream',
        // Header values are bytes, so the name travels percent-encoded.
        [HEADER.name]: encodeURIComponent(file.name),
        [HEADER.type]: file.type,
        [HEADER.size]: String(file.size),
        [HEADER.lastModified]: String(file.lastModified),
        [HEADER.sharedAt]: String(file.sharedAt),
        [HEADER.order]: String(order),
    };
}

function readCount(headers: Headers, name: string): number | undefined {
    const text = headers.get(name);
    const value = text == null || text.length === 0 ? Number.NaN : Number(text);

    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function readName(headers: Headers): string | undefined {
    try {
        const name = decodeURIComponent(headers.get(HEADER.name) ?? '');

        return name.length > 0 ? name : undefined;
    } catch {
        return undefined;
    }
}

function entryId(url: string): string | undefined {
    const path = new URL(url).pathname;
    const start = path.lastIndexOf(`/${ENTRY_FOLDER}`);

    return start < 0 ? undefined : path.slice(start + ENTRY_FOLDER.length + 1);
}

// Undefined for an entry this module didn't write, or wrote in a shape it can't read back.
function toEntry(url: string, headers: Headers): StoredEntry | undefined {
    const id = entryId(url);
    const name = readName(headers);
    const size = readCount(headers, HEADER.size);
    const lastModified = readCount(headers, HEADER.lastModified);
    const sharedAt = readCount(headers, HEADER.sharedAt);
    const order = readCount(headers, HEADER.order);
    if (id == null || name == null || size == null || lastModified == null || sharedAt == null || order == null) {
        return undefined;
    }

    return {
        file: { id, name, type: headers.get(HEADER.type) ?? '', size, lastModified, sharedAt },
        order,
        url,
    };
}

export function createShareInbox(options: ShareInboxOptions): ShareInbox {
    const { caches } = options;
    const now = options.now ?? (() => Date.now());
    const randomId = options.randomId ?? (() => crypto.randomUUID());
    const entryUrl = (id: string): string => new URL(`${ENTRY_FOLDER}${id}`, options.baseUrl).href;

    // Undefined while nothing was ever shared, so reading never creates the cache.
    const openExistingAsync = async (): Promise<ShareCache | undefined> => (
        caches != null && await caches.has(SHARE_CACHE_NAME) ? caches.open(SHARE_CACHE_NAME) : undefined
    );

    const listEntriesAsync = async (cache: ShareCache): Promise<StoredEntry[]> => {
        const entries: StoredEntry[] = [];
        for (const request of await cache.keys()) {
            const response = await cache.match(request.url);
            const entry = response == null ? undefined : toEntry(request.url, response.headers);
            if (entry != null) {
                entries.push(entry);
            }
        }

        return entries.sort((first, second) => (
            first.file.sharedAt - second.file.sharedAt || first.order - second.order
        ));
    };

    const findUrlAsync = async (cache: ShareCache, id: string): Promise<string | undefined> => (
        (await cache.keys()).find(request => entryId(request.url) === id)?.url
    );

    return {
        addAsync: async files => {
            if (caches == null) {
                throw new Error('Cache storage is not available');
            }

            const cache = await caches.open(SHARE_CACHE_NAME);
            const sharedAt = now();
            const added: SharedFile[] = [];
            try {
                // One at a time, so a large share is never held in memory twice.
                for (const [order, source] of files.entries()) {
                    const file: SharedFile = {
                        id: randomId(),
                        name: source.name,
                        type: source.type,
                        size: source.size,
                        lastModified: source.lastModified,
                        sharedAt,
                    };
                    await cache.put(entryUrl(file.id), new Response(source, { headers: toHeaders(file, order) }));
                    added.push(file);
                }
            } catch (error) {
                await Promise.all(added.map(file => cache.delete(entryUrl(file.id)).catch(() => false)));
                throw error;
            }

            return added;
        },
        listAsync: async () => {
            const cache = await openExistingAsync();

            return cache == null ? [] : (await listEntriesAsync(cache)).map(entry => entry.file);
        },
        readAsync: async id => {
            const cache = await openExistingAsync();
            if (cache == null) {
                return undefined;
            }

            const url = await findUrlAsync(cache, id);
            const response = url == null ? undefined : await cache.match(url);
            const entry = url == null || response == null ? undefined : toEntry(url, response.headers);
            if (response == null || entry == null) {
                return undefined;
            }

            const { name, type, lastModified } = entry.file;

            return new File([await response.blob()], name, { type, lastModified });
        },
        removeAsync: async ids => {
            const cache = await openExistingAsync();
            if (cache == null || ids.length === 0) {
                return;
            }

            const wanted = new Set(ids);
            const urls = (await cache.keys()).map(request => request.url).filter(url => wanted.has(entryId(url) ?? ''));
            await Promise.all(urls.map(url => cache.delete(url)));
        },
        clearAsync: async () => {
            await caches?.delete(SHARE_CACHE_NAME);
        },
    };
}
