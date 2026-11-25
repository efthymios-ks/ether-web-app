import { ClientError } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { h } from '../dom.js';
import type { Translation } from '../localization/translationTypes.js';
import { describeClientError, isVerifyFailed, reportDamaged } from '../transfers/fileErrors.js';

// Received files leave the app as one ZIP, which carries each file's modified date as sent (SV-04).
// The ZIP is a Blob the client builds from the stored pages; the browser downloads it through an object URL.

const OBJECT_URL_LIFETIME_MS = 60_000;

export function downloadBlob(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const link = h('a', { attrs: { href: url, download: name, hidden: true } });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}

// "ether_yyyyMMdd_HHmm.zip" in local time: letters, digits and underscores only, so it is valid on every file
// system and sorts by date. A second ZIP in the same minute gets the browser's own " (1)".
export function zipFileName(now: Date = new Date()): string {
    const pad = (value: number): string => `${value}`.padStart(2, '0');
    const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;

    return `ether_${day}_${time}.zip`;
}

export interface ZipDownloadOptions {
    readonly fileIds: readonly string[];
    readonly sessionId: string;
}

// Builds the ZIP, downloads it and marks the files saved. A damaged stored copy stops it before any download.
export async function downloadZipAsync(context: AppContext, options: ZipDownloadOptions): Promise<boolean> {
    const { client, dialogs } = context;
    if (options.fileIds.length === 0) {
        return false;
    }

    try {
        const blob = await client.buildZipAsync(options.sessionId, options.fileIds);
        downloadBlob(blob, zipFileName());
        await client.markSavedAsync(options.sessionId, options.fileIds);
        context.logger.info('store', 'received files downloaded as a ZIP', { count: options.fileIds.length, bytes: blob.size });
        context.notifyDataChanged();
        dialogs.toast({ key: 'transfers.zip.downloaded', params: { count: options.fileIds.length } }, { tone: 'ok' });

        return true;
    } catch (error) {
        if (isVerifyFailed(error)) {
            const fileId = error instanceof ClientError ? error.fileId : undefined;
            const records = await client.listFilesAsync({ sessionId: options.sessionId, direction: 'in' }).catch(() => []);
            const name = records.find(record => record.fileId === fileId)?.name;
            reportDamaged(context, name, options.sessionId);

            return false;
        }

        context.logger.warn('store', 'ZIP download failed', { error });
        const detail = error instanceof ClientError
            ? describeClientError(error)
            : (error instanceof Error ? error.message : '');
        const text: Translation = detail === ''
            ? { key: 'transfers.zip.failed' }
            : { key: 'transfers.zip.failedWithDetail', params: { detail } };
        dialogs.toast(text, { tone: 'fail' });

        return false;
    }
}
