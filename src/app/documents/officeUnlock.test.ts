import { describe, expect, it } from 'vitest';
import type { OfficeEncryption } from '../../media/office/encryption/officeEncryptionTypes.js';
import { DocumentError } from './documentTypes.js';
import type { DocumentRequest } from './documentTypes.js';
import { unlockOfficeFileAsync } from './officeUnlock.js';
import type { OfficeUnlockOptions } from './officeUnlock.js';
import type { PasswordReason } from './passwordPrompt.js';

// Opening a locked Word document or workbook: the prompt asks until a password opens it, and every way it can
// end is a DocumentError with the words to show.

const PLAIN = Uint8Array.of(0x50, 0x4b, 0x03, 0x04);

const OPTIONS: OfficeUnlockOptions = {
    texts: {
        unsupported: 'documents.word.encryptionUnsupported',
        cancelled: { key: 'documents.word.passwordCancelled' },
        damaged: { key: 'documents.word.unreadable' },
    },
    waitForPaintAsync: async () => undefined,
};

// A file that opens with `secret`; `tried` records every password it was given.
function lockedWith(secret: string, tried: string[] = []): OfficeEncryption {
    return {
        kind: 'password',
        scheme: 'Agile encryption, AES-256 with SHA-512',
        unlockAsync: async password => {
            tried.push(password);

            return password === secret ? PLAIN : undefined;
        },
    };
}

// A request whose prompt answers with the given passwords in turn, then cancels; `asked` records why it asked.
function requestAnswering(answers: readonly string[], asked: PasswordReason[] = []): DocumentRequest {
    const queue = [...answers];

    return {
        file: new Blob(),
        name: 'locked.docx',
        signal: new AbortController().signal,
        askPasswordAsync: async reason => {
            asked.push(reason);

            return queue.shift();
        },
    };
}

async function failureOfAsync(opening: Promise<unknown>): Promise<readonly [string, string]> {
    try {
        await opening;
    } catch (error) {
        if (error instanceof DocumentError) {
            return [error.failure, error.message];
        }
    }

    return ['none', ''];
}

describe('unlockOfficeFileAsync', () => {
    it('asks again after a wrong password, and opens with the right one', async () => {
        // Arrange
        const asked: PasswordReason[] = [];
        const tried: string[] = [];

        // Act
        const request = requestAnswering(['wrong', 'secret'], asked);
        const plain = await unlockOfficeFileAsync(lockedWith('secret', tried), request, OPTIONS);

        // Assert
        expect(plain).toBe(PLAIN);
        expect(asked).toEqual(['needed', 'incorrect']);
        expect(tried).toEqual(['wrong', 'secret']);
    });

    it('tries a silent password first and asks nothing when it opens the file', async () => {
        // Arrange
        const asked: PasswordReason[] = [];
        const options = { ...OPTIONS, silentPassword: 'VelvetSweatshop' };

        // Act
        const plain = await unlockOfficeFileAsync(lockedWith('VelvetSweatshop'), requestAnswering([], asked), options);

        // Assert
        expect(plain).toBe(PLAIN);
        expect(asked).toEqual([]);
    });

    it('stays closed after Cancel', async () => {
        // Act
        const opening = unlockOfficeFileAsync(lockedWith('secret'), requestAnswering([]), OPTIONS);
        const failure = await failureOfAsync(opening);

        // Assert
        expect(failure).toEqual(['password-cancelled', 'The document needs its password to open.']);
    });

    it('says why encryption that can’t be opened here can’t, without asking', async () => {
        // Arrange
        const asked: PasswordReason[] = [];
        const encryption: OfficeEncryption = {
            kind: 'unsupported',
            scheme: 'Information Rights Management',
            reason: 'Only Office can open it.',
        };

        // Act
        const failure = await failureOfAsync(unlockOfficeFileAsync(encryption, requestAnswering([], asked), OPTIONS));

        // Assert
        expect(failure)
            .toEqual(['unreadable', 'This document’s encryption isn’t supported. Only Office can open it.']);
        expect(asked).toEqual([]);
    });

    it('says the file is damaged when the right password leads to data that doesn’t decrypt', async () => {
        // Arrange
        const encryption: OfficeEncryption = {
            kind: 'password',
            scheme: 'Standard encryption, AES-128 with SHA-1',
            unlockAsync: async () => {
                throw new Error('It decrypted to something other than an Office package.');
            },
        };

        // Act
        const failure = await failureOfAsync(unlockOfficeFileAsync(encryption, requestAnswering(['secret']), OPTIONS));

        // Assert
        expect(failure).toEqual([
            'unreadable',
            'This document can’t be shown. The file is damaged, or it isn’t a Word document.',
        ]);
    });

    it('stops without trying the password once the viewer has moved on', async () => {
        // Arrange
        const controller = new AbortController();
        const tried: string[] = [];
        const request = { ...requestAnswering(['secret']), signal: controller.signal };
        controller.abort();

        // Act
        const failure = await failureOfAsync(unlockOfficeFileAsync(lockedWith('secret', tried), request, OPTIONS));

        // Assert
        expect(failure[0]).toBe('password-cancelled');
        expect(tried).toEqual([]);
    });
});
