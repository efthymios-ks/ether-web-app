import type { ShareInbox, SharedFile } from '../../core/shareInbox.js';

// An in-memory share inbox for UI tests: the files the service worker would have stored, and the calls made.

export interface FakeShareInbox extends ShareInbox {
    // The ids still stored, in the order they were shared.
    readonly ids: readonly string[];
    readonly removed: string[];
    // Stores files as one share made at `sharedAt`; returns their records.
    share(files: readonly File[], sharedAt?: number): SharedFile[];
    // Makes reading this file fail, as a stored copy the browser dropped does.
    lose(id: string): void;
}

export function createSharedTestFile(name: string, size: number = 1000, type: string = 'image/jpeg'): File {
    return new File([new Uint8Array(size)], name, { type, lastModified: Date.parse('2026-11-23T08:00:00Z') });
}

export function createFakeShareInbox(): FakeShareInbox {
    const stored = new Map<string, { readonly info: SharedFile; readonly file: File | undefined }>();
    const removed: string[] = [];
    let nextId = 1;

    const share = (files: readonly File[], sharedAt: number = Date.now()): SharedFile[] => files.map(file => {
        const info: SharedFile = {
            id: `shared-${nextId++}`,
            name: file.name,
            type: file.type,
            size: file.size,
            lastModified: file.lastModified,
            sharedAt,
        };
        stored.set(info.id, { info, file });

        return info;
    });

    return {
        get ids() {
            return [...stored.keys()];
        },
        removed,
        share,
        lose: id => {
            const entry = stored.get(id);
            if (entry != null) {
                stored.set(id, { info: entry.info, file: undefined });
            }
        },
        addAsync: async files => share(files),
        listAsync: async () => [...stored.values()].map(entry => entry.info),
        readAsync: async id => stored.get(id)?.file,
        removeAsync: async ids => {
            for (const id of ids) {
                if (stored.delete(id)) {
                    removed.push(id);
                }
            }
        },
        clearAsync: async () => {
            removed.push(...stored.keys());
            stored.clear();
        },
    };
}
