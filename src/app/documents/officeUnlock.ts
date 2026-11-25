import type { OfficeEncryption } from '../../media/office/encryption/officeEncryptionTypes.js';
import type { Translation, TranslationKey } from '../localization/translationTypes.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRequest } from './documentTypes.js';
import { unlockWithPasswordAsync } from './passwordPrompt.js';

// Opens a Word document or an Excel workbook that is encrypted with a password: the stage's password prompt asks,
// and asks again after a wrong password, until the file opens or the user cancels. The password goes to the
// decryption and nowhere else; the plain file lives only as long as the view that shows it.

export interface OfficeUnlockTexts {
    // Why the file can't be opened at all, a template whose {reason} is the encryption's own reason, which the
    // file reader gives in English, e.g. "This document’s encryption isn’t supported. {reason}"
    readonly unsupported: TranslationKey;
    // What stays after Cancel.
    readonly cancelled: Translation;
    // When a password passes the check but the data behind it doesn't decrypt.
    readonly damaged: Translation;
}

export interface OfficeUnlockOptions {
    readonly texts: OfficeUnlockTexts;
    // A password to try before asking, as Excel tries its own for workbooks only protected against changes.
    readonly silentPassword?: string;
    // Lets the spinner show before a password is tried: hashing it for the key keeps the page busy for a moment.
    readonly waitForPaintAsync?: () => Promise<void>;
}

export function waitForPaintAsync(): Promise<void> {
    return new Promise(resolve => {
        const next = (): void => {
            setTimeout(resolve, 0);
        };
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(next);
        } else {
            next();
        }
    });
}

// The plain file. Throws a DocumentError when the encryption can't be opened here ('unreadable'), when the user
// cancels ('password-cancelled'), or when the data is damaged.
export async function unlockOfficeFileAsync(
    encryption: OfficeEncryption,
    request: DocumentRequest,
    options: OfficeUnlockOptions,
): Promise<Uint8Array> {
    const { texts } = options;
    if (encryption.kind === 'unsupported') {
        throw new DocumentError('unreadable', { key: texts.unsupported, params: { reason: encryption.reason } });
    }

    const tryPasswordAsync = async (password: string): Promise<Uint8Array | undefined> => {
        await (options.waitForPaintAsync ?? waitForPaintAsync)();
        if (request.signal.aborted) {
            throw new DocumentError('password-cancelled', texts.cancelled);
        }

        try {
            return await encryption.unlockAsync(password);
        } catch {
            throw new DocumentError('unreadable', texts.damaged);
        }
    };

    if (options.silentPassword != null) {
        const opened = await tryPasswordAsync(options.silentPassword);
        if (opened != null) {
            return opened;
        }
    }

    const plain = await unlockWithPasswordAsync(request.askPasswordAsync, tryPasswordAsync);
    if (plain == null) {
        throw new DocumentError('password-cancelled', texts.cancelled);
    }

    return plain;
}
