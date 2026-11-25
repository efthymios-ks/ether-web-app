import type { FileRecord } from '../../client/clientTypes.js';
import { toGalleryItem } from '../../client/gallery.js';
import type { AppContext } from '../appContext.js';
import { openGalleryViewer } from '../gallery/galleryViewer.js';
import { openFileDetails } from '../history/fileDetails.js';
import { downloadZipAsync } from '../saving/zipDownload.js';
import { describeClientError, peerNameFor } from './fileErrors.js';
import { fileRef } from './fileRef.js';

// Row actions (§7.6) with their confirmations, and errors turned into toasts (CL-07), in fileErrors.ts' words.

export { describeClientError };

export interface FileActions {
    acceptAsync(record: FileRecord): Promise<void>;
    declineAsync(record: FileRecord): Promise<void>;
    pauseAsync(record: FileRecord): Promise<void>;
    resumeAsync(record: FileRecord): Promise<void>;
    cancelAsync(record: FileRecord): Promise<void>;
    deletePartialAsync(record: FileRecord): Promise<void>;
    deleteReceivedAsync(record: FileRecord): Promise<boolean>;
    sendAgainAsync(record: FileRecord): Promise<void>;
    // The only way files leave the app: one ZIP that keeps their dates.
    downloadZipAsync(fileIds: readonly string[], sessionId: string): Promise<boolean>;
    pickAgain(): void;
    details(record: FileRecord): void;
}

export function createFileActions(context: AppContext): FileActions {
    const { client, dialogs } = context;

    const runAsync = async (task: () => Promise<void>): Promise<void> => {
        try {
            await task();
        } catch (error) {
            context.logger.warn('xfer', 'file action failed', { error });
            dialogs.toast(describeClientError(error), { tone: 'fail' });
        }
    };

    const peerName = (record: FileRecord): string => peerNameFor(context, record.sessionId);

    const actions: FileActions = {
        acceptAsync: record => runAsync(() => client.acceptIncomingAsync(fileRef(record))),
        declineAsync: record => runAsync(() => client.rejectIncomingAsync(fileRef(record), 'declined')),
        pauseAsync: record => runAsync(() => client.pauseAsync(fileRef(record))),
        resumeAsync: record => runAsync(() => client.resumeAsync(fileRef(record))),
        // Stopping a file deletes what arrived of it on both devices; there is nothing to keep or to decide.
        cancelAsync: async record => {
            const isOut = record.direction === 'out';
            const isConfirmed = await dialogs.confirmAsync({
                title: { key: isOut ? 'transfers.stopSendingTitle' : 'transfers.stopReceivingTitle' },
                message: {
                    key: isOut ? 'transfers.file.stopSendingMessage' : 'transfers.file.stopReceivingMessage',
                    params: { name: record.name, peer: peerName(record) },
                },
                confirmLabel: { key: 'common.stop' },
                cancelLabel: { key: isOut ? 'transfers.keepSending' : 'transfers.keepReceiving' },
                danger: true,
            });
            if (!isConfirmed) {
                return;
            }

            await runAsync(() => client.cancelAsync(fileRef(record)));
        },
        // Throws away what arrived of a file that isn't moving, on both devices.
        deletePartialAsync: async record => {
            const isConfirmed = await dialogs.confirmAsync({
                title: { key: 'transfers.file.deletePartialTitle' },
                message: {
                    key: record.direction === 'out'
                        ? 'transfers.file.deletePartialSent'
                        : 'transfers.file.deletePartialReceived',
                    params: { name: record.name, peer: peerName(record) },
                },
                confirmLabel: { key: 'common.delete' },
                danger: true,
            });
            if (isConfirmed) {
                await runAsync(() => client.deletePartialAsync(fileRef(record)));
            }
        },
        deleteReceivedAsync: async record => {
            const isConfirmed = await dialogs.confirmAsync({
                title: { key: 'transfers.file.deleteTitle' },
                message: {
                    key: record.savedAt == null
                        ? 'transfers.file.deleteNotDownloaded'
                        : 'transfers.file.deleteDownloaded',
                    params: { name: record.name },
                },
                confirmLabel: { key: 'common.delete' },
                danger: true,
            });
            if (!isConfirmed) {
                return false;
            }

            await runAsync(() => client.deleteReceivedAsync(fileRef(record)));

            return true;
        },
        sendAgainAsync: record => runAsync(async () => {
            await client.sendAgainAsync(fileRef(record));
            dialogs.toast({ key: 'transfers.file.sendingAgain', params: { name: record.name } });
        }),
        downloadZipAsync: (fileIds, sessionId) => downloadZipAsync(context, { fileIds, sessionId }),
        pickAgain: () => context.pickFilesToResume(),
        // Opened from outside the list, the file has no neighbours, so its preview opens the viewer on it alone.
        details: record => openFileDetails({
            context,
            actions,
            record,
            onView: () => openGalleryViewer({
                context,
                actions,
                sessionId: record.sessionId,
                items: [toGalleryItem(record)],
                index: 0,
                onChanged: () => undefined,
            }),
        }),
    };

    return actions;
}
