import type { AppContext, Screen } from '../appContext.js';
import { h } from '../dom.js';
import { createFilesPanel } from '../gallery/filesPanel.js';
import type { FilesPanel } from '../gallery/filesPanel.js';
import type { PairingFlow } from '../pairing/pairingFlow.js';
import type { FileActions } from '../transfers/fileActions.js';
import { createPickerBar } from '../transfers/pickerBar.js';
import { createTotalProgress } from '../transfers/totalProgress.js';
import type { TotalProgress } from '../transfers/totalProgress.js';
import { createUnfinishedElsewhereCard } from '../transfers/unfinishedElsewhere.js';
import { createSessionStatus } from './sessionStatus.js';

// One paired device (§4.5, §7.6): the peer bar across the top, the unfinished files of other devices while
// connected, the picker buttons, always shown, then one list of every file of the session, received and sent
// (gallery/filesPanel.ts), each row with its own progress. The Total progress floats at the bottom left over the
// page (transfers/totalProgress.ts) and steps aside while files are being selected. On wide screens the session
// takes the whole width (D8), so the files get the room. Pairing again lives on the peer bar. Clearing this
// session's files builds the list and the Total again, so no row, progress or selection outlives what it showed.

export interface SessionScreenOptions {
    readonly context: AppContext;
    readonly flow: PairingFlow;
    readonly actions: FileActions;
    readonly sessionId: string;
    readonly scroller: HTMLElement;
}

export interface SessionScreen extends Screen {
    readonly sessionId: string;
}

export function createSessionScreen(options: SessionScreenOptions): SessionScreen {
    const { context, flow, actions, sessionId, scroller } = options;
    const status = createSessionStatus(context, flow, sessionId);
    const elsewhere = createUnfinishedElsewhereCard({ context, sessionId });
    const pickers = createPickerBar({ context, sessionId });

    const createTotal = (): TotalProgress => createTotalProgress({ context, sessionId, onGone: () => pickers.focus() });

    const createFiles = (): FilesPanel => createFilesPanel({
        context,
        actions,
        sessionId,
        scroller,
        onSelectingChange: isSelecting => total.setHidden(isSelecting),
    });

    let total = createTotal();
    let files = createFiles();
    const element = h('section', {
        class: 'screen session-screen',
        attrs: { 'aria-labelledby': 'session-title' },
        children: [status.element, elsewhere.element, pickers.element, files.element, total.element],
    });

    const unsubscribe = context.client.on('session-cleared', clearedId => {
        if (clearedId !== sessionId) {
            return;
        }

        const [oldFiles, oldTotal] = [files, total];
        oldFiles.dispose();
        oldTotal.dispose();
        total = createTotal();
        files = createFiles();
        oldFiles.element.replaceWith(files.element);
        oldTotal.element.replaceWith(total.element);
    });

    return {
        element,
        sessionId,
        title: context.sessions.find(sessionId)?.peerName ?? 'Device',
        dispose: () => {
            unsubscribe();
            status.dispose();
            elsewhere.dispose();
            pickers.dispose();
            files.dispose();
            total.dispose();
        },
    };
}
