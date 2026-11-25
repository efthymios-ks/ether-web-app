import { ClientError } from '../../client/clientTypes.js';
import type { ClientErrorCode } from '../../client/clientTypes.js';
import type { AppContext } from '../appContext.js';
import { t, toDisplayString } from '../localization/translations.js';
import type { DisplayText, Translation, TranslationKey } from '../localization/translationTypes.js';

// Errors in the user's words: the client's errors by their code (CL-07), and a received copy that no longer
// matches its hash ('verify-failed', note 'damaged'), from which nothing is downloaded, shared or saved, and which
// the user is told to ask for again.

// What each client error means to the user, in the translation files' words; the client's own message is for the
// logs.
const ERROR_TEXT: Readonly<Record<ClientErrorCode, TranslationKey>> = Object.freeze({
    'not-connected': 'errors.client.notConnected',
    'busy': 'errors.client.busy',
    'code-invalid': 'errors.client.codeInvalid',
    'code-expired': 'errors.client.codeExpired',
    'code-version': 'errors.client.codeVersion',
    'code-used': 'errors.client.codeUsed',
    'gathering-timeout': 'errors.client.gatheringTimeout',
    'connect-timeout': 'errors.client.connectTimeout',
    'ice-failed': 'errors.client.iceFailed',
    'protocol-version': 'errors.client.protocolVersion',
    'no-space': 'errors.client.noSpace',
    'storage-full': 'errors.client.storageFull',
    'file-not-found': 'errors.client.fileNotFound',
    'file-unreadable': 'errors.client.fileUnreadable',
    'not-supported': 'errors.client.notSupported',
    'invalid-state': 'errors.client.invalidState',
    'canceled': 'errors.client.canceled',
    'timeout': 'errors.client.timeout',
    'internal': 'errors.client.internal',
    'invalid-argument': 'errors.client.invalidArgument',
    'verify-failed': 'errors.client.verifyFailed',
});

// A client error in the user's words; any other error shows its own message, which comes from a library.
export function describeClientError(error: unknown): DisplayText {
    if (error instanceof ClientError) {
        return { key: ERROR_TEXT[error.code] ?? 'errors.generic' };
    }

    return error instanceof Error && error.message.length > 0 ? error.message : { key: 'errors.generic' };
}

export function isVerifyFailed(error: unknown): boolean {
    return error instanceof ClientError && error.code === 'verify-failed';
}

// The peer's name for the words of a session; a session always has one, so the fallback is only a safety net.
export function peerNameFor(context: AppContext, sessionId: string): string {
    const peer = context.client.peer;
    if (peer != null && peer.sessionId === sessionId) {
        return peer.displayName;
    }

    return context.sessions.find(sessionId)?.peerName ?? t('transfers.otherDevice');
}

// "The stored copy of report.pdf is damaged. Ask Pixel 8 to send it again.", or without a name when none is known.
export function damagedText(name: string | undefined, peerName: string): Translation {
    return name == null
        ? { key: 'errors.damagedUnnamed', params: { peer: peerName } }
        : { key: 'errors.damaged', params: { name, peer: peerName } };
}

// Shows the damaged-copy message as a toast and returns its words for the row or status line.
export function reportDamaged(context: AppContext, name: string | undefined, sessionId: string): string {
    const text = damagedText(name, peerNameFor(context, sessionId));
    context.dialogs.toast(text, { tone: 'fail', durationMs: 8000 });

    return toDisplayString(text);
}
