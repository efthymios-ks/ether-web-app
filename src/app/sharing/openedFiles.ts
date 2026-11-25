import type { ShareInbox, ShareOutcome } from '../../core/shareInbox.js';

// PK-10: "Open with Ether". On desktop Chrome and Edge the installed app is among the programs that open
// a photo, a video, a PDF or a ZIP (the manifest's file_handlers). The browser starts it at `./?open=files`
// in a window of its own and hands the page the files through window.launchQueue. They go into the share inbox,
// and from there on they are shared files (PK-08, PK-09): the window that holds the connection asks to send
// them, or Home keeps them.

// The browser hands the files moments after the page starts; past this the page starts without them.
const LAUNCH_FILES_TIMEOUT_MS = 3000;

// Minimal typings: the File Handling and Launch Handler APIs are not in the TypeScript DOM lib.
export interface LaunchedHandle {
    // 'file' or 'directory'.
    readonly kind: string;
    getFile?(): Promise<File>;
}

export interface LaunchParams {
    readonly files?: readonly LaunchedHandle[];
}

export interface LaunchQueue {
    setConsumer(consumer: (params: LaunchParams) => void): void;
}

export interface OpenedFilesOptions {
    readonly launchQueue: LaunchQueue;
    readonly inbox: Pick<ShareInbox, 'addAsync'>;
    // Tells the windows that are open that files were stored, as the service worker does after a share.
    readonly notifyAsync: () => Promise<void>;
    readonly timeoutMs?: number;
}

// The launch the browser hands this page; undefined when none comes in time.
function waitForLaunchAsync(launchQueue: LaunchQueue, timeoutMs: number): Promise<LaunchParams | undefined> {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(undefined), timeoutMs);
        launchQueue.setConsumer(params => {
            clearTimeout(timer);
            resolve(params);
        });
    });
}

async function readFilesAsync(handles: readonly LaunchedHandle[]): Promise<File[]> {
    const files: File[] = [];
    for (const handle of handles) {
        if (handle.kind === 'file' && handle.getFile != null) {
            files.push(await handle.getFile());
        }
    }

    return files;
}

// Stores the files this page was opened with in the share inbox, all of them or none, and says how it went,
// as `?share=` says it for a share: received, failed, or undefined when no file came.
export async function storeOpenedFilesAsync(options: OpenedFilesOptions): Promise<ShareOutcome | undefined> {
    const params = await waitForLaunchAsync(options.launchQueue, options.timeoutMs ?? LAUNCH_FILES_TIMEOUT_MS);
    try {
        const files = await readFilesAsync(params?.files ?? []);
        if (files.length === 0) {
            return undefined;
        }

        await options.inbox.addAsync(files);
    } catch {
        // A file moved or deleted before it was read, or storage that is full.
        return 'failed';
    }

    // The files are stored either way; a window that missed the word finds them when it next looks.
    await options.notifyAsync().catch(() => undefined);

    return 'received';
}
