import { SHARE_OUTCOMES, SHARE_OUTCOME_PARAMETER } from '../../core/shareInbox.js';
import type { ShareOutcome } from '../../core/shareInbox.js';

// PK-07: after it takes a share, the service worker opens the app at `./?share=received` (or `empty`, `failed`).
// PK-10: the file manager opens the installed app at `./?open=files`, the action of the manifest's
// file_handlers.

export const OPEN_LAUNCH_PARAMETER = 'open';
export const OPEN_LAUNCH_FILES = 'files';

// Reads a parameter once and removes it from the address, so a reload doesn't act on it again.
// The rest of the query (`?debug=1`) and the `#` part stay.
function takeParameter(name: string, location: Location, history: History): string | undefined {
    const query = new URLSearchParams(location.search);
    const value = query.get(name);
    if (value == null) {
        return undefined;
    }

    query.delete(name);
    const rest = query.toString();
    const search = rest.length > 0 ? `?${rest}` : '';
    try {
        history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
    } catch {
        // The address keeps the note; it only says how the app was opened.
    }

    return value;
}

// How the share that opened this page ended.
export function takeShareOutcome(
    location: Location = globalThis.location,
    history: History = globalThis.history,
): ShareOutcome | undefined {
    const value = takeParameter(SHARE_OUTCOME_PARAMETER, location, history);

    return SHARE_OUTCOMES.find(outcome => outcome === value);
}

// Whether the file manager opened this page with files, which window.launchQueue then hands it
// (openedFiles.ts).
export function takeOpenLaunch(
    location: Location = globalThis.location,
    history: History = globalThis.history,
): boolean {
    return takeParameter(OPEN_LAUNCH_PARAMETER, location, history) === OPEN_LAUNCH_FILES;
}
