import type { BatchBudget } from './batches.js';
import type { BatchRecord, Direction, FileRecord, FileState, Pagination, SessionRecord } from './clientTypes.js';

// What the client keeps on this device, and the calls it keeps it with (CL-04). The client knows only this
// interface; `src/storage` implements it on IndexedDB, following the §7.2 write rules.

export interface StoredPagination extends Pagination {
    // Sender: hashes of acknowledged pages, 32 bytes each. The receiver keeps them in its page records.
    readonly pageHashes?: Uint8Array;
    // Receiver: CRC-32 of the saved pages so far (SV-04), left out once it is unknown (the ZIP then reads the pages).
    readonly crc32?: number;
    // Receiver: CRC-32 of the saved pages before the last one, for a resume that sends the last page again.
    readonly crc32Previous?: number;
}

export interface StoredFile extends Omit<FileRecord, 'pagination'> {
    readonly pagination?: StoredPagination;
    // Receiver: CRC-32 of the whole file, kept once it is done (SV-04).
    readonly crc32?: number;
    // Receiver: the page size rootHash was computed with, kept once it is done, so a sender can check its copy against it.
    readonly rootPageSize?: number;
    // The content and the name without the folder (the manifest's contentId), to find a file already here from another send.
    readonly contentId?: string;
}

export interface StoredPage {
    readonly sessionId: string;
    readonly fileId: string;
    readonly pageIndex: number;
    readonly data: Blob;
    readonly hash: Uint8Array;
}

export interface StoredThumb {
    readonly sessionId: string;
    readonly fileId: string;
    readonly data: Blob;
    readonly createdAt: number;
}

// Batches stored before `canceled` existed lack it; it reads as 0.
export interface StoredBatch extends Omit<BatchRecord, 'canceled'> {
    readonly canceled?: number;
    // The sizes of the files that ended received, or were already on the receiver, so a reload keeps them.
    readonly bytesDone?: number;
    // Receiver: the user's answer to the batch prompt and the bytes it still allows.
    readonly budget?: BatchBudget;
    // Receiver: made for files offered on their own, counting each member once.
    readonly singleOfferFileIds?: readonly string[];
}

export interface CleanupOptions {
    readonly now: number;
    readonly keepPartialDays: number;
    readonly keepHistoryDays: number;
    readonly keepHistoryPerSession: number;
}

export interface CleanupResult {
    readonly expiredPartials: number;
    readonly trimmedHistory: number;
}

export interface ClientStorage {
    readDeviceIdAsync(): Promise<string | undefined>;
    writeDeviceIdAsync(deviceId: string): Promise<void>;
    readSettingsAsync(): Promise<unknown>;
    writeSettingsAsync(settings: unknown): Promise<void>;

    getSessionAsync(sessionId: string): Promise<SessionRecord | undefined>;
    putSessionAsync(session: SessionRecord): Promise<void>;
    listSessionsAsync(): Promise<SessionRecord[]>;

    getFileAsync(sessionId: string, fileId: string, direction: Direction): Promise<StoredFile | undefined>;
    putFileAsync(file: StoredFile): Promise<void>;
    deleteFileAsync(sessionId: string, fileId: string, direction: Direction): Promise<void>;
    listFilesAsync(sessionId: string): Promise<StoredFile[]>;
    listFilesInStatesAsync(sessionId: string, states: readonly FileState[]): Promise<StoredFile[]>;
    findFilesByFileIdAsync(fileId: string): Promise<StoredFile[]>;
    countUnfinishedAsync(sessionId: string): Promise<number>;

    // §7.2: the page Blob and the updated file record in one transaction.
    writePageAsync(page: StoredPage, file: StoredFile): Promise<void>;
    readPagesAsync(sessionId: string, fileId: string): Promise<StoredPage[]>;
    // The file record and the removal of its pages from `fromPage` on, in one transaction.
    putFileDeletingPagesAsync(file: StoredFile, fromPage?: number): Promise<void>;
    // Reads the stored record and writes `patch(current)` in the same transaction, so a change never lands on an
    // older copy and never undoes a state written meanwhile. Undefined from `patch` writes nothing.
    // With `deletePages`, the file's pages go in that transaction too, only when the patch is written.
    patchFileAsync(
        sessionId: string,
        fileId: string,
        direction: Direction,
        patch: (current: StoredFile) => StoredFile | undefined,
        options?: { readonly deletePages?: boolean },
    ): Promise<StoredFile | undefined>;
    // §7.5: moves a partial and its pages into another session.
    movePartialAsync(from: StoredFile, to: StoredFile): Promise<void>;

    getBatchAsync(sessionId: string, batchId: string): Promise<StoredBatch | undefined>;
    putBatchAsync(batch: StoredBatch): Promise<void>;
    listBatchesAsync(sessionId: string): Promise<StoredBatch[]>;

    getThumbAsync(sessionId: string, fileId: string): Promise<StoredThumb | undefined>;
    putThumbAsync(thumb: StoredThumb): Promise<void>;
    deleteThumbAsync(sessionId: string, fileId: string): Promise<void>;

    cleanupAsync(options: CleanupOptions): Promise<CleanupResult>;
    clearSessionAsync(sessionId: string): Promise<void>;
    // One transaction: the file records (with the pages of received ones), thumbnails and batches of one session.
    removeSessionFilesAsync(
        sessionId: string,
        removal: { readonly files: readonly StoredFile[]; readonly thumbFileIds: readonly string[]; readonly batchIds: readonly string[] },
    ): Promise<void>;
    // Everything but the device ID and settings, logs included.
    clearAllAsync(): Promise<void>;
}

// A full device: the browser fails writes with this error once the quota is reached (PW-08).
export function isQuotaExceeded(error: unknown): boolean {
    return error instanceof DOMException && (error.name === 'QuotaExceededError' || error.code === 22);
}
