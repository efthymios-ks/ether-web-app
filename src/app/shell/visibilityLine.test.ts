import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../testing/appHarness.js';
import type { TestApp, TestAppOptions } from '../testing/appHarness.js';
import { createSession } from '../testing/fakeClient.js';

// Home's "Visible to" line under the identity, and what the nearby controller tells discovery, on a fixed clock.

const NOW = Date.parse('2026-11-28T12:00:00Z');
const MINUTE = 60_000;
const SECRET_ONE = 'A'.repeat(43);
const SECRET_TWO = 'B'.repeat(43);

let harness: TestApp | undefined;

async function startAsync(options: TestAppOptions = {}): Promise<TestApp> {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    harness = createTestApp(options);
    await harness.app.startAsync();
    await vi.advanceTimersByTimeAsync(0);

    return harness;
}

function line(app: TestApp): HTMLElement | null {
    return app.root.querySelector<HTMLElement>('.me-visibility');
}

// The line's words, or undefined while it is hidden.
function lineText(app: TestApp): string | null | undefined {
    const element = line(app);

    return element == null || element.hidden ? undefined : element.textContent;
}

function choiceSheet(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"][data-sheet="visibility"]');
}

describe('Home’s Visible to line', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        vi.useRealTimers();
    });

    it('says nothing while the device is visible to everyone', async () => {
        // Act
        const app = await startAsync();

        // Assert
        expect(line(app)).not.toBeNull();
        expect(lineText(app)).toBeUndefined();
        expect(line(app)?.previousElementSibling?.classList.contains('me')).toBe(true);
    });

    it.each([
        ['paired', 'Visible to paired devices only'],
        ['none', 'Visible to no one'],
    ] as const)('says so under the identity when it is visible to %s', async (visibleTo, text) => {
        // Act
        const app = await startAsync({ client: { settings: { visibleTo } } });
        const button = line(app)?.querySelector('button');

        // Assert
        expect(lineText(app)).toBe(text);
        expect(button?.dataset.action).toBe('change-visibility');
        expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
    });

    it('is hidden while Find nearby devices is off, since nothing is announced then', async () => {
        // Arrange
        const app = await startAsync({ client: { settings: { visibleTo: 'none', findNearbyDevices: false } } });
        const whileOff = lineText(app);

        // Act
        await app.client.configureAsync({ findNearbyDevices: true });

        // Assert
        expect(whileOff).toBeUndefined();
        expect(lineText(app)).toBe('Visible to no one');
    });

    it('opens the same choice, and goes away with focus on Home once Everyone nearby is picked', async () => {
        // Arrange
        const app = await startAsync({ client: { settings: { visibleTo: 'paired' } } });
        const button = line(app)?.querySelector<HTMLButtonElement>('button');
        button?.focus();

        // Act
        button?.click();
        const isOpen = choiceSheet() != null;
        choiceSheet()?.querySelector<HTMLButtonElement>('[data-choice="everyone"]')?.click();
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(isOpen).toBe(true);
        expect(choiceSheet()).toBeNull();
        expect(app.client.settings.visibleTo).toBe('everyone');
        expect(lineText(app)).toBeUndefined();
        expect(document.activeElement).toBe(app.root.querySelector('#home-title'));
    });

    it('counts Everyone for 10 minutes down by the minute, then says paired devices again', async () => {
        // Arrange
        const app = await startAsync({ client: { settings: { visibleTo: 'paired' } } });
        line(app)?.querySelector<HTMLButtonElement>('button')?.click();

        // Act
        choiceSheet()?.querySelector<HTMLButtonElement>('[data-choice="everyone-window"]')?.click();
        await vi.advanceTimersByTimeAsync(0);
        const atStart = lineText(app);
        await vi.advanceTimersByTimeAsync(MINUTE);
        const aMinuteLater = lineText(app);
        await vi.advanceTimersByTimeAsync(9 * MINUTE);

        // Assert
        expect(atStart).toBe('Visible to everyone for 10 min');
        expect(aMinuteLater).toBe('Visible to everyone for 9 min');
        expect(lineText(app)).toBe('Visible to paired devices only');
    });

    it('keeps the ten minutes across a reload, with what is left, and tells discovery when they end', async () => {
        // Arrange
        const first = await startAsync({ client: { settings: { visibleTo: 'none' } } });
        line(first)?.querySelector<HTMLButtonElement>('button')?.click();
        choiceSheet()?.querySelector<HTMLButtonElement>('[data-choice="everyone-window"]')?.click();
        await vi.advanceTimersByTimeAsync(3 * MINUTE);
        const stored = first.client.settings;
        first.dispose();

        // Act
        harness = createTestApp({ client: { settings: stored } });
        await harness.app.startAsync();
        await vi.advanceTimersByTimeAsync(0);
        const second = harness;
        const afterReload = lineText(second);
        const started = second.discovery.starts[0];
        await vi.advanceTimersByTimeAsync(7 * MINUTE);

        // Assert
        expect(afterReload).toBe('Visible to everyone for 7 min');
        expect(started).toMatchObject({ visibility: 'none', everyoneUntil: NOW + 10 * MINUTE });
        expect(lineText(second)).toBe('Visible to no one');
    });
});

describe('what the nearby controller tells discovery about who sees this device', () => {
    afterEach(() => {
        harness?.dispose();
        harness = undefined;
        vi.useRealTimers();
    });

    it('says nothing extra while the device is visible to everyone, as before', async () => {
        // Act
        const app = await startAsync({ client: { pairSecrets: [SECRET_ONE] } });

        // Assert
        expect(app.discovery.starts).toHaveLength(1);
        expect(app.discovery.starts[0]).toMatchObject({ pairSecrets: [SECRET_ONE] });
        expect(app.discovery.starts[0]?.visibility).toBeUndefined();
        expect(app.discovery.starts[0]?.everyoneUntil).toBeUndefined();
    });

    it('passes the choice and the pair secrets, the most recently connected first, and each change', async () => {
        // Arrange
        const app = await startAsync({
            client: {
                settings: { visibleTo: 'paired' },
                sessions: [createSession()],
                pairSecrets: [SECRET_ONE],
            },
        });

        // Act
        await app.client.configureAsync({ visibleTo: 'none' });
        await app.client.configureAsync({ visibleToEveryoneUntil: NOW + 10 * MINUTE });
        app.client.pairSecrets = [SECRET_TWO, SECRET_ONE];
        app.client.emit('paired-devices');
        await vi.advanceTimersByTimeAsync(500);
        await app.client.configureAsync({ askBeforeReceiving: false });

        // Assert
        const started = app.discovery.starts
            .map(identity => [identity.visibility, identity.everyoneUntil, identity.pairSecrets]);
        expect(started).toEqual([
                ['paired', undefined, [SECRET_ONE]],
                ['none', undefined, [SECRET_ONE]],
                ['none', NOW + 10 * MINUTE, [SECRET_ONE]],
                ['none', NOW + 10 * MINUTE, [SECRET_TWO, SECRET_ONE]],
            ]);
        expect(app.discovery.stopCount).toBe(0);
    });

    it('forgets a pairing’s secret once Clear all data runs', async () => {
        // Arrange
        const app = await startAsync({ client: { settings: { visibleTo: 'paired' }, pairSecrets: [SECRET_ONE] } });

        // Act
        await app.client.clearAllAsync();
        await vi.advanceTimersByTimeAsync(500);

        // Assert
        expect(app.discovery.starts.at(-1)?.pairSecrets).toBeUndefined();
        expect(app.discovery.starts).toHaveLength(2);
    });

    it('still lists the devices it sees and asks them while visible to no one', async () => {
        // Arrange
        const app = await startAsync({ client: { settings: { visibleTo: 'none' } } });

        // Act
        app.discovery.setDevices([{ nearbyId: 'nearby-pixel', name: 'Pixel 8', deviceType: 'phone', lastSeenAt: NOW }]);
        await vi.advanceTimersByTimeAsync(0);
        const card = app.root.querySelector<HTMLButtonElement>('.nearby-connect[aria-label="Connect to Pixel 8"]');

        // Assert
        expect(card).not.toBeNull();
        expect(card?.disabled).toBe(false);
        expect(lineText(app)).toBe('Visible to no one');
    });
});
