// §2: Ether needs IndexedDB. The startup guard and device detection ask here, so no other code names it.
// This file imports nothing, so any layer may use it.

export function isStorageSupported(scope: typeof globalThis = globalThis): boolean {
    return scope.indexedDB != null;
}
