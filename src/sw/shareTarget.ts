import { SHARE_OUTCOME_PARAMETER } from '../core/shareInbox.js';
import type { ShareInbox, ShareOutcome } from '../core/shareInbox.js';

// The manifest's share_target: the system's share sheet posts the chosen files to `share` as multipart form data.
// The worker keeps them in the share inbox and answers with a redirect to the app, so a share works offline and
// with no page open. A title, text or link that comes along is a plain form field, and those are left out:
// Ether sends files only.

// The `action` of share_target in public/manifest.webmanifest, relative to the worker's scope.
export const SHARE_ACTION = 'share';

export interface ShareTargetEnvironment {
    // The worker's scope, e.g. `https://<user>.github.io/ether-web-app/`.
    readonly scope: string;
    readonly inbox: Pick<ShareInbox, 'addAsync'>;
    // Tells the windows that are open that a share was stored.
    notifyAsync(): Promise<void>;
}

export function isShareRequest(request: Pick<Request, 'method' | 'url'>, scope: string): boolean {
    if (request.method !== 'POST') {
        return false;
    }

    const url = new URL(request.url);
    const action = new URL(SHARE_ACTION, scope);

    return url.origin === action.origin && url.pathname === action.pathname;
}

// The app's own address with how the share ended, built from the worker's scope and never from the request,
// so nothing that was shared can end up in an address, least of all another site's.
export function shareLaunchUrl(scope: string, outcome?: ShareOutcome): string {
    const url = new URL('./', scope);
    if (outcome != null) {
        url.searchParams.set(SHARE_OUTCOME_PARAMETER, outcome);
    }

    return url.href;
}

// A share comes from the browser itself, with no referrer or the app's own. A form on another site that posts
// here is not a share. The address alone can't prove who posts, which is also why the app never sends a shared
// file without the person's Send.
function isFromAnotherSite(request: Pick<Request, 'referrer'>, scope: string): boolean {
    let referrer: URL;
    try {
        referrer = new URL(request.referrer);
    } catch {
        // No referrer.
        return false;
    }

    const isWebAddress = referrer.protocol === 'https:' || referrer.protocol === 'http:';

    return isWebAddress && referrer.origin !== new URL(scope).origin;
}

// An empty file input posts one nameless, empty part.
function isSharedFile(value: FormDataEntryValue): value is File {
    return typeof value !== 'string' && !(value.name.length === 0 && value.size === 0);
}

async function storeShareAsync(request: Request, environment: ShareTargetEnvironment): Promise<ShareOutcome> {
    const form = await request.formData();
    const files: File[] = [];
    form.forEach(value => {
        if (isSharedFile(value)) {
            files.push(value);
        }
    });
    if (files.length === 0) {
        return 'empty';
    }

    await environment.inbox.addAsync(files);
    // The files are stored either way; a window that missed the message finds them when it next looks.
    await environment.notifyAsync().catch(() => undefined);

    return 'received';
}

// Always answers with a redirect to the app (303, so the POST becomes a GET): the page says what happened.
export async function handleShareAsync(request: Request, environment: ShareTargetEnvironment): Promise<Response> {
    if (isFromAnotherSite(request, environment.scope)) {
        return Response.redirect(shareLaunchUrl(environment.scope), 303);
    }

    let outcome: ShareOutcome;
    try {
        outcome = await storeShareAsync(request, environment);
    } catch {
        // A body that can't be read, or storage that is full.
        outcome = 'failed';
    }

    return Response.redirect(shareLaunchUrl(environment.scope, outcome), 303);
}
