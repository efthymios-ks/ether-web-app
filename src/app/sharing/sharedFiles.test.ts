import { afterEach, describe, expect, it } from 'vitest';
import type { BatchProgress, SessionKnown } from '../../client/clientTypes.js';
import type { SharedFile } from '../../core/shareInbox.js';
import { setLanguage, t } from '../localization/translations.js';
import { createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import { createFileRecord, createSession } from '../testing/fakeClient.js';
import { createFakeShareInbox, createSharedTestFile } from '../testing/fakeShareInbox.js';
import type { FakeShareInbox } from '../testing/fakeShareInbox.js';
import { SHARE_FAILED_TEXT, SHARE_FAILED_TITLE } from '../shell/startupGuards.js';
import {
    SHARE_EMPTY_TEXT,
    SHARE_EXPIRY_MS,
    sharedCardNote,
    sharedCardText,
    sharedDiscardedText,
    sharedExpiredText,
    sharedPromptMessage,
    sharedPromptTitle,
} from './sharedFiles.js';

// PK-08, PK-09: files shared into the app from the system's share sheet: the card on Home, the question once connected,
// Discard, and the day after which unsent files go.

const PEER = 'Pixel 8 · Blue Otter';
// Longer than the wait before the question looks again while another dialog is open.
const RETRY_WAIT_MS = 320;

let harness: TestApp | undefined;
let notifyShare: () => void = () => undefined;

function photos(count: number): File[] {
    return Array.from({ length: count }, (_, index) => createSharedTestFile(`IMG_000${index + 1}.jpg`, 1_500_000));
}

async function startAsync(inbox: FakeShareInbox, options: TestAppOptions = {}): Promise<TestApp> {
    harness = createTestApp({
        ...options,
        client: { sessions: [createSession()], ...options.client },
        app: {
            shareInbox: inbox,
            serviceWorker: {
                onUpdateReady: () => () => undefined,
                applyUpdate: () => undefined,
                onShareReceived: handler => {
                    notifyShare = handler;

                    return () => undefined;
                },
            },
            ...options.app,
        },
    });
    await harness.app.startAsync();

    return harness;
}

async function connectAsync(app: TestApp, connectionId: string = 'connection-1'): Promise<void> {
    app.client.connect({ connectionId });
    await settleAsync(20);
}

function card(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.home-panel .shared-files');
}

function cardText(): string | null | undefined {
    return card()?.querySelector('.prompt-text')?.textContent;
}

function cardButton(action: 'send-shared' | 'discard-shared'): HTMLButtonElement | null {
    return card()?.querySelector<HTMLButtonElement>(`[data-action="${action}"]`) ?? null;
}

function prompt(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"][data-prompt="shared"]');
}

function promptButton(answer: 'send' | 'not-now'): HTMLButtonElement | null {
    return prompt()?.querySelector<HTMLButtonElement>(`[data-answer="${answer}"]`) ?? null;
}

function toasts(): Array<string | null> {
    return [...document.querySelectorAll('.toast')].map(toast => toast.textContent);
}

function batchProgress(batchId: string, overrides: Partial<BatchProgress> = {}): BatchProgress {
    return {
        batchId,
        sessionId: 'session-1',
        direction: 'out',
        total: 3,
        done: 3,
        saved: 0,
        failed: 0,
        canceled: 0,
        bytesDone: 4_500_000,
        totalBytes: 4_500_000,
        bytesPerSecond: 0,
        ...overrides,
    };
}

function sentBatchId(app: TestApp): string {
    return `batch-${app.client.calls.findIndex(call => call.method === 'sendFilesAsync') + 1}`;
}

describe('shared files', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        notifyShare = () => undefined;
    });

    it('shows a card on Home while no device is connected, with Discard and no question', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));

        // Act
        await startAsync(inbox);

        // Assert
        expect(card()?.hidden).toBe(false);
        expect(card()?.getAttribute('aria-label')).toBe('Shared files');
        expect(cardText()).toBe('3 files ready to send. Connect to a device to send them.');
        expect(card()?.querySelector('.prompt-note')?.textContent)
            .toBe('4.5 MB · Deleted after 24 hours if not sent.');
        expect(cardButton('discard-shared')?.textContent).toBe('Discard');
        expect(cardButton('send-shared')?.hidden).toBe(true);
        expect(prompt()).toBeNull();
    });

    it('keeps the card under the identity, above the nearby devices', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(1));

        // Act
        const { root } = await startAsync(inbox);
        const order = [...(root.querySelector('.home-panel')?.children ?? [])]
            .map(child => child.className.split(' ')[0]);

        // Assert
        // The Visible to line, hidden while visible to everyone, stays right under the identity.
        expect(order.slice(0, 4)).toEqual(['home-heading', 'me', 'me-visibility', 'home-shared']);
        expect(card()?.parentElement?.className).toBe('home-shared');
    });

    it('shows nothing while nothing was shared', async () => {
        // Arrange
        const inbox = createFakeShareInbox();

        // Act
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Assert
        expect(card()?.hidden).toBe(true);
        expect(prompt()).toBeNull();
    });

    it('asks once a device connects: Not now and Send, with focus on Send', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);

        // Act
        await connectAsync(app);

        // Assert
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
        expect(prompt()?.querySelector('.dialog-message')?.textContent).toBe('4.5 MB');
        expect(prompt()?.querySelector('.peer-avatar')).not.toBeNull();
        expect([...(prompt()?.querySelectorAll('.dialog-actions button') ?? [])].map(button => button.textContent))
            .toEqual(['Not now', 'Send']);
        expect(document.activeElement).toBe(promptButton('send'));
    });

    it('names a single shared file in the question', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share([createSharedTestFile('contract.pdf', 2_100_000, 'application/pdf')]);
        const app = await startAsync(inbox);

        // Act
        await connectAsync(app);

        // Assert
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 1 shared file to ${PEER}?`);
        expect(prompt()?.querySelector('.dialog-message')?.textContent).toBe('contract.pdf · 2.1 MB');
    });

    it('sends them as one batch through the normal send path and opens the session', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        const files = photos(3);
        inbox.share(files);
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        promptButton('send')?.click();
        await settleAsync(20);

        // Assert
        expect(app.client.callsTo('sendFilesAsync')).toEqual([[files, undefined]]);
        expect(app.app.route).toEqual({ name: 'session', sessionId: 'session-1' });
        expect(prompt()).toBeNull();
        expect(card()?.hidden).toBe(true);
    });

    it('keeps the stored copies until their batch has ended, then deletes them', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('send')?.click();
        await settleAsync(20);
        const batchId = sentBatchId(app);

        // Act
        app.client.emit('batch-progress', batchProgress(batchId, { done: 1 }));
        await settleAsync();
        const whileMoving = [...inbox.ids];
        app.client.emit('batch-progress', batchProgress(batchId, { done: 2, failed: 1 }));
        await settleAsync();

        // Assert
        expect(whileMoving).toEqual(['shared-1', 'shared-2', 'shared-3']);
        expect(inbox.ids).toEqual([]);
        expect(card()?.hidden).toBe(true);
    });

    it('leaves the copies alone when another batch ends', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('send')?.click();
        await settleAsync(20);

        // Act
        app.client.emit('batch-progress', batchProgress('batch-of-picked-files'));
        app.client.emit('batch-progress', batchProgress(sentBatchId(app), { sessionId: 'session-other' }));
        await settleAsync();

        // Assert
        expect(inbox.ids).toEqual(['shared-1', 'shared-2', 'shared-3']);
    });

    it('offers the files again after a reload in the middle of their transfer', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const first = await startAsync(inbox);
        await connectAsync(first);
        promptButton('send')?.click();
        await settleAsync(20);
        first.dispose();

        // Act
        const second = await startAsync(inbox);
        const onHome = card()?.querySelector('.prompt-text')?.textContent;
        await connectAsync(second);

        // Assert
        expect(onHome).toBe('3 files ready to send. Connect to a device to send them.');
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
    });

    it('keeps the files on Not now, offers Send on the card, and doesn’t ask this connection again', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        promptButton('not-now')?.click();
        app.client.emit('peer', 'renamed', app.client.peer ?? app.client.connect());
        await settleAsync(20);

        // Assert
        expect(prompt()).toBeNull();
        expect(inbox.ids).toHaveLength(3);
        expect(card()?.querySelector('.prompt-text')?.textContent).toBe(`3 shared files ready to send to ${PEER}.`);
        expect(cardButton('send-shared')?.hidden).toBe(false);
        expect(cardButton('discard-shared')?.hidden).toBe(false);
    });

    it('takes Escape as Not now', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2));
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settleAsync(20);

        // Assert
        expect(prompt()).toBeNull();
        expect(app.client.callsTo('sendFilesAsync')).toEqual([]);
        expect(inbox.ids).toHaveLength(2);
    });

    it('sends from Home’s card after Not now', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        const files = photos(2);
        inbox.share(files);
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('not-now')?.click();

        // Act
        cardButton('send-shared')?.click();
        await settleAsync(20);

        // Assert
        expect(app.client.callsTo('sendFilesAsync')).toEqual([[files, undefined]]);
        expect(card()?.hidden).toBe(true);
    });

    it('asks again on the next connection after Not now', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('not-now')?.click();
        app.client.setState('lost');
        await settleAsync(20);
        const whileLost = card()?.querySelector('.prompt-text')?.textContent;

        // Act
        await connectAsync(app, 'connection-2');

        // Assert
        expect(whileLost).toBe('3 files ready to send. Connect to a device to send them.');
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
    });

    it('closes the question when the link drops, and asks again once a device connects', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        app.client.setState('lost');
        await settleAsync(20);
        const afterDrop = prompt();
        await connectAsync(app, 'connection-2');

        // Assert
        expect(afterDrop).toBeNull();
        expect(inbox.ids).toHaveLength(3);
        expect(prompt()).not.toBeNull();
    });

    it('waits for the Restore prompt to be answered before it asks', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        const received = createFileRecord({ direction: 'in', state: 'done', hasData: true });
        const app = await startAsync(inbox, { client: { files: [received] } });
        const known: SessionKnown = {
            sessionId: 'session-1',
            peerName: PEER,
            lastConnectedAt: Date.parse('2026-11-23T20:07:00'),
            receivedCount: 1,
            sentCount: 0,
            unfinishedCount: 0,
        };

        // Act
        app.client.connect();
        app.client.emit('session-known', known);
        await settleAsync(RETRY_WAIT_MS);
        const whileAsked = prompt();
        document.querySelector<HTMLButtonElement>('.restore-prompt [data-choice="restore"]')?.click();
        await settleAsync(RETRY_WAIT_MS);

        // Assert
        expect(whileAsked).toBeNull();
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
    });

    it('picks up files shared while the page is open and connected, and asks at once', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        inbox.share(photos(2));
        notifyShare();
        await settleAsync(20);

        // Assert
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 2 shared files to ${PEER}?`);
    });

    it('changes the open question in place when more files arrive', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2));
        const app = await startAsync(inbox);
        await connectAsync(app);
        const open = prompt();
        const sendButton = promptButton('send');

        // Act
        inbox.share([createSharedTestFile('clip.mov', 3_000_000, 'video/quicktime')]);
        notifyShare();
        await settleAsync(20);

        // Assert
        expect(prompt()).toBe(open);
        expect(promptButton('send')).toBe(sendButton);
        expect(open?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
        expect(open?.querySelector('.dialog-message')?.textContent).toBe('6.0 MB');
    });

    it('asks again when new files arrive after Not now, for all that wait', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2));
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('not-now')?.click();

        // Act
        inbox.share([createSharedTestFile('clip.mov', 3_000_000, 'video/quicktime')]);
        notifyShare();
        await settleAsync(20);

        // Assert
        expect(prompt()?.querySelector('.dialog-title')?.textContent).toBe(`Send 3 shared files to ${PEER}?`);
    });

    it('looks again when the page shows again', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        await startAsync(inbox);
        inbox.share(photos(1));

        // Act
        document.dispatchEvent(new Event('visibilitychange'));
        await settleAsync(20);

        // Assert
        expect(cardText()).toBe('1 file ready to send. Connect to a device to send it.');
    });

    it('says with a toast that files wait when they arrive while Home isn’t on screen', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        const app = await startAsync(inbox);
        app.app.navigate({ name: 'pair' });

        // Act
        inbox.share(photos(2));
        notifyShare();
        await settleAsync(20);

        // Assert
        expect(toasts()).toContain('2 files ready to send. Connect to a device to send them.');
    });

    it('discards them: the copies go, the card hides, a toast says so and focus goes to Home', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));
        await startAsync(inbox);
        cardButton('discard-shared')?.focus();

        // Act
        cardButton('discard-shared')?.click();
        await settleAsync(20);

        // Assert
        expect(inbox.ids).toEqual([]);
        expect(inbox.removed).toEqual(['shared-1', 'shared-2', 'shared-3']);
        expect(card()?.hidden).toBe(true);
        expect(toasts()).toContain('3 shared files discarded. The originals stay where they were.');
        expect(document.activeElement?.id).toBe('home-title');
    });

    it('deletes files that weren’t sent within a day, and says so once', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2), Date.now() - SHARE_EXPIRY_MS - 1000);
        inbox.share([createSharedTestFile('today.jpg')], Date.now() - 60_000);

        // Act
        await startAsync(inbox);
        document.dispatchEvent(new Event('visibilitychange'));
        await settleAsync(20);

        // Assert
        expect(inbox.ids).toEqual(['shared-3']);
        expect(cardText()).toBe('1 file ready to send. Connect to a device to send it.');
        const expiredText = '2 shared files weren’t sent within 24 hours and were deleted.';
        expect(toasts().filter(text => text === expiredText)).toHaveLength(1);
    });

    it('deletes a file when its day runs out while the page is open', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(1), Date.now() - SHARE_EXPIRY_MS + 80);
        await startAsync(inbox);
        const before = card()?.hidden;

        // Act
        await settleAsync(200);

        // Assert
        expect(before).toBe(false);
        expect(inbox.ids).toEqual([]);
        expect(card()?.hidden).toBe(true);
        expect(toasts()).toContain('1 shared file wasn’t sent within 24 hours and was deleted.');
    });

    it('never expires a copy whose batch is still on its way', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(1), Date.now() - SHARE_EXPIRY_MS + 150);
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('send')?.click();
        await settleAsync(20);

        // Act
        await settleAsync(250);
        document.dispatchEvent(new Event('visibilitychange'));
        await settleAsync(20);

        // Assert
        expect(inbox.ids).toEqual(['shared-1']);
    });

    it('keeps the files when sending fails, and doesn’t ask this connection again', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2));
        const app = await startAsync(inbox);
        await connectAsync(app);
        app.client.sendFilesAsync = async () => Promise.reject(new Error('The queue is full.'));

        // Act
        promptButton('send')?.click();
        await settleAsync(20);

        // Assert
        expect(inbox.ids).toHaveLength(2);
        expect(prompt()).toBeNull();
        expect(card()?.hidden).toBe(false);
        expect(toasts()).toContain('The queue is full.');
    });

    it('says so when the stored copies can’t be read', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(1));
        inbox.lose('shared-1');
        const app = await startAsync(inbox);
        await connectAsync(app);

        // Act
        promptButton('send')?.click();
        await settleAsync(20);

        // Assert
        expect(app.client.callsTo('sendFilesAsync')).toEqual([]);
        expect(toasts()).toContain('The shared files couldn’t be read. Share them again.');
        expect(prompt()).toBeNull();
    });

    it('says a share that couldn’t be stored didn’t arrive', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        harness = createTestApp({ app: { shareInbox: inbox } });

        // Act
        await harness.app.startAsync({ shareOutcome: 'failed' });
        const dialog = document.querySelector('[role="dialog"]');

        // Assert
        expect(dialog?.querySelector('.dialog-title')?.textContent).toBe(t(SHARE_FAILED_TITLE));
        expect(dialog?.querySelector('.dialog-message')?.textContent).toBe(t(SHARE_FAILED_TEXT));
    });

    it('says a share without files was left out', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        harness = createTestApp({ app: { shareInbox: inbox } });

        // Act
        await harness.app.startAsync({ shareOutcome: 'empty' });

        // Assert
        expect(toasts()).toEqual([t(SHARE_EMPTY_TEXT)]);
        expect(card()?.hidden).toBe(true);
    });

    it('drops every stored copy on Clear all data, the ones on their way included', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(2));
        const app = await startAsync(inbox);
        await connectAsync(app);
        promptButton('send')?.click();
        await settleAsync(20);
        inbox.share([createSharedTestFile('later.jpg')]);
        notifyShare();
        await settleAsync(20);

        // Act
        await app.app.clearSharedFilesAsync();

        // Assert
        expect(inbox.ids).toEqual([]);
        expect(card()?.hidden).toBe(true);
        expect(prompt()).toBeNull();
    });

    it('shows nothing on iPhone, which has no share target', async () => {
        // Arrange
        const inbox = createFakeShareInbox();
        inbox.share(photos(3));

        // Act
        const app = await startAsync(inbox, { platform: 'ios' });
        await connectAsync(app);

        // Assert
        expect(card()).toBeNull();
        expect(prompt()).toBeNull();
        expect(inbox.ids).toHaveLength(3);
    });
});

describe('shared files wording', () => {
    const first: SharedFile = { id: 'a', name: 'a.jpg', type: 'image/jpeg', size: 1_200_000, lastModified: 0, sharedAt: 0 };
    const one = [first];
    const many = [first, { ...first, id: 'b', name: 'b.jpg', size: 800_000 }];

    afterEach(() => {
        setLanguage('en');
        localStorage.clear();
    });

    it('keeps each sentence whole for one file and for several', () => {
        // Act & Assert
        expect(t(sharedPromptTitle(1, 'Pixel 8'))).toBe('Send 1 shared file to Pixel 8?');
        expect(t(sharedPromptTitle(1240, 'Pixel 8'))).toBe('Send 1,240 shared files to Pixel 8?');
        expect(t(sharedPromptMessage(one))).toBe('a.jpg · 1.2 MB');
        expect(t(sharedPromptMessage(many))).toBe('2.0 MB');
        expect(t(sharedCardText(1))).toBe('1 file ready to send. Connect to a device to send it.');
        expect(t(sharedCardText(3))).toBe('3 files ready to send. Connect to a device to send them.');
        expect(t(sharedCardText(1, 'Pixel 8'))).toBe('1 shared file ready to send to Pixel 8.');
        expect(t(sharedCardText(3, 'Pixel 8'))).toBe('3 shared files ready to send to Pixel 8.');
        expect(t(sharedCardNote(many))).toBe('2.0 MB · Deleted after 24 hours if not sent.');
        expect(t(sharedCardNote(many, 60 * 60 * 1000))).toBe('2.0 MB · Deleted after 1 hour if not sent.');
        expect(t(sharedDiscardedText(1))).toBe('1 shared file discarded. The original stays where it was.');
        expect(t(sharedDiscardedText(2))).toBe('2 shared files discarded. The originals stay where they were.');
        expect(t(sharedExpiredText(1))).toBe('1 shared file wasn’t sent within 24 hours and was deleted.');
        expect(t(sharedExpiredText(2))).toBe('2 shared files weren’t sent within 24 hours and were deleted.');
    });

    it('words each sentence whole in Greek, with the plural each number needs', () => {
        // Arrange
        setLanguage('el');

        // Act
        const texts = [
            t(sharedPromptTitle(1, 'Pixel 8')),
            t(sharedPromptTitle(1240, 'Pixel 8')),
            t(sharedPromptMessage(many)),
            t(sharedCardNote(many)),
            t(sharedExpiredText(1)),
        ];

        // Assert
        expect(texts).toEqual([
            'Να σταλεί 1 κοινοποιημένο αρχείο στη συσκευή Pixel 8;',
            'Να σταλούν 1.240 κοινοποιημένα αρχεία στη συσκευή Pixel 8;',
            '2,0 MB',
            '2,0 MB · Διαγραφή σε 24 ώρες, αν δεν γίνει αποστολή.',
            '1 κοινοποιημένο αρχείο δεν στάλθηκε μέσα σε 24 ώρες και διαγράφηκε.',
        ]);
    });
});
