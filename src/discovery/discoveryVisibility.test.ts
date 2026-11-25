import { describe, expect, it } from 'vitest';
import { createLogger } from '../core/logger.js';
import type { LogEntry } from '../core/logger.js';
import { createMemorySink } from '../core/logSinks.js';
import { createPairSecret } from '../core/pairSecret.js';
import type { Visibility } from '../core/visibility.js';
import { FAKE_WALL_START, FakeClock } from '../network/fakeEnvironment.js';
import { createDiscovery, MAX_ANNOUNCED_PAIRS, NEARBY_EVENT_KIND, QUIET_EVENT_KIND } from './discovery.js';
import type { DiscoveryTimings } from './discovery.js';
import type { Discovery, OwnNearbyIdentity, PairRequest, PairRequestOutcome } from './discoveryTypes.js';
import { createFakeDiscoveryEnvironment, FakeSessionStore, FakeStun } from './fakeDiscoveryEnvironment.js';
import type { FakeDiscoveryEnvironment } from './fakeDiscoveryEnvironment.js';
import { FakeRelayNetwork } from './fakeRelay.js';
import type { RelayEventShape } from './fakeRelay.js';
import { deriveRoomAsync, openSealedAsync } from './nearbyCrypto.js';

// Who sees whom for each "Visible to": three kinds of device share one room on fake relays. The quiet one changes
// its visibility, a paired one holds its pair secret, and a stranger holds a secret of its own that opens nothing.

// The first stands for Ether's own relay; the other two keep events and replay them, as public relays do.
const RELAYS = ['wss://relay-one.test', 'wss://relay-two.test', 'wss://relay-three.test'];
const STUN_SERVERS = ['stun:one.test:3478', 'stun:two.test:3478', 'stun:three.test:3478'];
const HOME = '203.0.113.7';
const OFFER = 'AEBAGBAFAYDQQCIKBMGA2DQPCAIREEYUCULBOGAZDINRYHI6D4QA';
const ANSWER = 'AEQCGBAFAYDQQCIKBMGA2DQPCAIREEYUCULBOGAZDINRYHI6D4QB';
const PIN = '86420975';
const MINUTE = 60_000;
const TIMINGS: DiscoveryTimings = {
    presenceMs: 30_000,
    presenceJitterMs: 5000,
    deviceTimeoutMs: 75_000,
    sweepMs: 5000,
    requestTimeoutMs: 60_000,
    answerGraceMs: 10_000,
    stunTimeoutMs: 5000,
    addressRecheckMs: 300_000,
    lookupRetryMs: [5000, 15_000],
    greetingDelayMs: [500, 2500],
    replaceQuietAfterMs: 40_000,
};

type Audience = Pick<OwnNearbyIdentity, 'visibility' | 'everyoneUntil' | 'pairSecrets' | 'pin'>;

interface TestDevice {
    readonly name: string;
    readonly discovery: Discovery;
    readonly sessionStore: FakeSessionStore;
    readonly fake: FakeDiscoveryEnvironment;
    readonly requests: PairRequest[];
    readonly ended: string[];
    // Every list the device published, to see that a row never doubled.
    readonly rowCounts: number[];
    entries(): LogEntry[];
    // Starts again with these changes, as a settings change does in the app.
    update(changes: Audience): void;
}

interface DeviceOptions extends Audience {
    // Its sockets' name, so a page that stays behind and its reload can be told apart.
    readonly client?: string;
    // The tab's sessionStorage: the same one again is a reload in that tab.
    readonly sessionStore?: FakeSessionStore;
}

interface World {
    readonly clock: FakeClock;
    readonly relays: FakeRelayNetwork;
    addDevice(name: string, options?: DeviceOptions): TestDevice;
    // The wall-clock time a number of minutes from now.
    minutesFromNow(minutes: number): number;
}

function createWorld(): World {
    const clock = new FakeClock();
    const relays = new FakeRelayNetwork(RELAYS);
    for (const relay of relays.relays.slice(1)) {
        relay.storesEvents = true;
    }

    return {
        clock,
        relays,
        minutesFromNow: minutes => FAKE_WALL_START + clock.time + minutes * MINUTE,
        addDevice: (name, options = {}) => {
            const { client, sessionStore: givenStore, ...audience } = options;
            const sessionStore = givenStore ?? new FakeSessionStore();
            const fake = createFakeDiscoveryEnvironment({
                clock,
                relays,
                stun: new FakeStun(HOME),
                client: client ?? name,
                sessionStore,
            });
            const memory = createMemorySink(2000);
            const { logger } = createLogger({
                sinks: [memory],
                routing: { debugLogging: true, level: 'debug', categoryLevels: {}, sinks: ['memory'] },
                now: clock.now,
            });
            const discovery = createDiscovery({
                logger,
                environment: fake.environment,
                relayUrls: RELAYS,
                ownRelayUrls: [RELAYS[0] ?? ''],
                stunServers: STUN_SERVERS,
                timings: TIMINGS,
            });
            let identity: OwnNearbyIdentity = {
                name,
                deviceType: name.startsWith('Phone') ? 'phone' : 'desktop',
                ...audience,
            };
            const device: TestDevice = {
                name,
                discovery,
                sessionStore,
                fake,
                requests: [],
                ended: [],
                rowCounts: [],
                entries: () => memory.entries(),
                update: changes => {
                    identity = { ...identity, ...changes };
                    discovery.start(identity);
                },
            };
            discovery.on('request', request => device.requests.push(request));
            discovery.on('request-ended', requestId => device.ended.push(requestId));
            discovery.on('devices', devices => device.rowCounts.push(devices.length));
            discovery.start(identity);

            return device;
        },
    };
}

// WebCrypto settles on the real event loop, so the tests poll real time for what follows a fake-clock step.
// Real time: a loaded machine runs the fake network slower, and a met condition returns at once.
async function waitForAsync(condition: () => boolean, description: string, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error(`Timed out waiting for ${description}`);
        }

        await new Promise(resolve => setTimeout(resolve, 2));
    }
}

// For checks that something does not happen: long enough for any message in flight to land.
async function settleAsync(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 60));
}

// Moves the shared clock in steps, letting each step's messages land before the next, as real time would.
async function passAsync(world: World, ms: number, stepMs = 5000): Promise<void> {
    for (let passed = 0; passed < ms; passed += stepMs) {
        world.clock.advance(Math.min(stepMs, ms - passed));
        await new Promise(resolve => setTimeout(resolve, 15));
    }
}

function names(device: TestDevice): string[] {
    return device.discovery.devices().map(entry => entry.name);
}

function lists(observer: TestDevice, name: string): boolean {
    return names(observer).includes(name);
}

function idOf(observer: TestDevice, name: string): string {
    const found = observer.discovery.devices().find(entry => entry.name === name);
    if (found == null) {
        throw new Error(`${observer.name} does not list ${name}`);
    }

    return found.nearbyId;
}

// Every device that is there greets a newcomer within 2.5 s, so after this each lists whom it can see.
async function joinAsync(world: World): Promise<void> {
    await settleAsync();
    await passAsync(world, 3000, 500);
    await settleAsync();
}

// The room with a paired device (which holds `secret`) and a stranger (which holds a secret of its own),
// both visible to everyone and listing each other.
async function createRoomAsync(secret: string): Promise<{
    readonly world: World;
    readonly paired: TestDevice;
    readonly stranger: TestDevice;
}> {
    const world = createWorld();
    const paired = world.addDevice('Laptop P', { pairSecrets: [secret] });
    const stranger = world.addDevice('Tablet X', { pairSecrets: [createPairSecret()] });
    await waitForAsync(() => lists(paired, 'Tablet X') && lists(stranger, 'Laptop P'), 'the room to form');

    return { world, paired, stranger };
}

interface RoomEvent {
    readonly kind: number;
    readonly publicKey: string;
    // What anyone who knows the room key reads in the event.
    readonly fields: Readonly<Record<string, unknown>>;
}

// The room as an outsider who knows the public address sees it: every event of the first relay, opened with the
// room key.
async function readRoomAsync(world: World): Promise<RoomEvent[]> {
    const room = await deriveRoomAsync(HOME);
    const published: readonly RelayEventShape[] = world.relays.relays[0]?.published ?? [];

    return Promise.all(published.map(async event => {
        const text = await openSealedAsync(room.key, event.content, room.tag);

        return {
            kind: event.kind,
            publicKey: event.pubkey,
            fields: JSON.parse(text ?? '{}') as Record<string, unknown>,
        };
    }));
}

function publishedCount(world: World): number {
    return world.relays.relays[0]?.published.length ?? 0;
}

async function requestAsync(asker: TestDevice, target: TestDevice, pin?: string): Promise<{
    readonly outcome: Promise<PairRequestOutcome>;
    readonly request: PairRequest;
}> {
    const before = target.requests.length;
    const options = pin == null ? {} : { pin };
    const outcome = asker.discovery.requestPairingAsync(idOf(asker, target.name), OFFER, options);
    outcome.catch(() => undefined);
    await waitForAsync(() => target.requests.length > before, `${target.name} to receive the request`);
    const request = target.requests.at(-1);
    if (request == null) {
        throw new Error('no request');
    }

    return { outcome, request };
}

describe('createDiscovery visibility: who sees a device', () => {
    it.each<[Visibility, boolean, boolean]>([
        ['everyone', true, true],
        ['paired', true, false],
        ['none', false, false],
    ])('visible to %s: a paired device lists it %s, a stranger %s, and it lists both', async (
        visibility,
        isSeenByPaired,
        isSeenByStranger,
    ) => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);

        // Act
        const quiet = world.addDevice('Phone H', { visibility, pairSecrets: [secret] });
        await joinAsync(world);
        const listedAtOnce = names(quiet);
        await passAsync(world, 40_000);
        await settleAsync();

        // Assert
        expect(listedAtOnce).toEqual(['Laptop P', 'Tablet X']);
        expect(lists(paired, 'Phone H')).toBe(isSeenByPaired);
        expect(lists(stranger, 'Phone H')).toBe(isSeenByStranger);
        expect(names(quiet)).toEqual(['Laptop P', 'Tablet X']);
        expect(quiet.discovery.status()).toBe('listening');
    });

    it('seals presence so the room reads no name, no id, and always the same number of keys', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret], pin: PIN });
        await joinAsync(world);
        await passAsync(world, 65_000);
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');

        // Act
        const sealed = (await readRoomAsync(world)).filter(event => event.kind === QUIET_EVENT_KIND);
        const frames = world.relays.relays.flatMap(relay => relay.frames).join('\n');

        // Assert
        expect(sealed.length).toBeGreaterThan(2);
        for (const event of sealed) {
            expect(Object.keys(event.fields).sort()).toEqual(
                event.fields.joined === true ? ['box', 'joined', 'keys', 't', 'v'] : ['box', 'keys', 't', 'v'],
            );
            expect(event.fields.keys).toHaveLength(MAX_ANNOUNCED_PAIRS);
            expect(JSON.stringify(event.fields)).not.toContain('Phone H');
        }

        expect(sealed.filter(event => event.fields.joined === true)).toHaveLength(1);
        expect(frames).not.toContain('Phone H');
        expect(frames).not.toContain(secret);
        expect(paired.discovery.devices().find(device => device.name === 'Phone H')).toMatchObject({
            deviceType: 'phone',
            hasPin: true,
        });
        expect(quiet.entries().some(entry => JSON.stringify(entry).includes(secret))).toBe(false);
    });

    it('asks the room for a greeting once and says nothing more while visible to no one', async () => {
        // Arrange
        const world = createWorld();
        const other = world.addDevice('Laptop P');
        await waitForAsync(() => other.discovery.status() === 'listening', 'the other device to listen');

        // Act
        const quiet = world.addDevice('Phone H', { visibility: 'none' });
        await joinAsync(world);
        await passAsync(world, 90_000);
        const events = await readRoomAsync(world);
        const quietEvents = events.filter(event => event.kind === QUIET_EVENT_KIND);

        // Assert
        expect(names(quiet)).toEqual(['Laptop P']);
        expect(quietEvents.map(event => event.fields)).toEqual([{ v: 1, t: 'sealed', joined: true, keys: [] }]);
        expect(new Set(events.map(event => event.publicKey)).size).toBe(2);
        expect(names(other)).toEqual([]);
    });

    it('announces to its eight most recently connected devices, and leaves an older pairing out', async () => {
        // Arrange
        const secrets = Array.from({ length: MAX_ANNOUNCED_PAIRS + 1 }, () => createPairSecret());
        const world = createWorld();
        const recent = world.addDevice('Laptop Recent', { pairSecrets: [secrets[0] ?? ''] });
        const eighth = world.addDevice('Laptop Eighth', { pairSecrets: [secrets[MAX_ANNOUNCED_PAIRS - 1] ?? ''] });
        const oldest = world.addDevice('Laptop Oldest', { pairSecrets: [secrets[MAX_ANNOUNCED_PAIRS] ?? ''] });
        await waitForAsync(() => names(oldest).length === 2, 'the room to form');

        // Act
        world.addDevice('Phone H', { visibility: 'paired', pairSecrets: secrets });
        await joinAsync(world);
        await passAsync(world, 40_000);
        await settleAsync();

        // Assert
        expect(lists(recent, 'Phone H')).toBe(true);
        expect(lists(eighth, 'Phone H')).toBe(true);
        expect(lists(oldest, 'Phone H')).toBe(false);
    });

    it('reads a paired device’s presence with a secret far down its own list', async () => {
        // Arrange
        const secret = createPairSecret();
        const others = Array.from({ length: 20 }, () => createPairSecret());
        const world = createWorld();
        const reader = world.addDevice('Laptop P', { pairSecrets: [...others, secret] });
        await waitForAsync(() => reader.discovery.status() === 'listening', 'the reader to listen');

        // Act
        world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await waitForAsync(() => lists(reader, 'Phone H'), 'the reader to list it');

        // Assert
        expect(names(reader)).toEqual(['Phone H']);
    });

    it('shows two devices that are both visible to paired devices only to each other', async () => {
        // Arrange
        const secret = createPairSecret();
        const world = createWorld();
        const stranger = world.addDevice('Tablet X');
        const first = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await waitForAsync(() => lists(first, 'Tablet X'), 'the first to list the stranger');

        // Act
        const second = world.addDevice('Laptop P', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);

        // Assert
        expect(names(first)).toEqual(['Laptop P', 'Tablet X']);
        expect(names(second)).toEqual(['Phone H', 'Tablet X']);
        expect(names(stranger)).toEqual([]);
    });
});

describe('createDiscovery visibility: requests', () => {
    it('shows a device that is visible to no one to the one device it asks, and to nobody else', async () => {
        // Arrange
        const { world, paired, stranger } = await createRoomAsync(createPairSecret());
        const quiet = world.addDevice('Phone H', { visibility: 'none' });
        await joinAsync(world);

        // Act
        const { outcome, request } = await requestAsync(quiet, stranger);
        await stranger.discovery.acceptAsync(request.requestId, ANSWER);
        const result = await outcome;
        await passAsync(world, 40_000);
        const envelopes = (await readRoomAsync(world)).filter(event => event.fields.t === 'direct');

        // Assert
        expect(result).toEqual({ kind: 'accepted', answerCode: ANSWER });
        expect(request.from).toMatchObject({ name: 'Phone H', deviceType: 'phone' });
        expect(request.offerCode).toBe(OFFER);
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(lists(paired, 'Phone H')).toBe(false);
        expect(paired.requests).toEqual([]);
        expect(envelopes.length).toBeGreaterThan(0);
        expect(JSON.stringify(envelopes.map(event => event.fields))).not.toContain('Phone H');
    });

    it('takes a paired device’s request with the PIN while visible to paired devices only', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret], pin: PIN });
        await joinAsync(world);

        // Act
        const missing = await paired.discovery.requestPairingAsync(idOf(paired, 'Phone H'), OFFER);
        const { outcome, request } = await requestAsync(paired, quiet, PIN);
        await quiet.discovery.acceptAsync(request.requestId, ANSWER);

        // Assert
        expect(missing).toEqual({ kind: 'pin-required' });
        expect(request.isPinVerified).toBe(true);
        expect(request.from.name).toBe('Laptop P');
        await expect(outcome).resolves.toEqual({ kind: 'accepted', answerCode: ANSWER });
    });

    it('lets a device that is visible to paired devices only ask a stranger, who answers it', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);

        // Act
        const { outcome, request } = await requestAsync(quiet, stranger);
        await stranger.discovery.declineAsync(request.requestId);

        // Assert
        await expect(outcome).resolves.toEqual({ kind: 'declined' });
        expect(lists(stranger, 'Phone H')).toBe(false);
    });
});

describe('createDiscovery visibility: leaving and coming back', () => {
    it('says goodbye to its paired devices when the page hides, and comes back as the same row', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);
        const before = idOf(paired, 'Phone H');

        // Act
        quiet.fake.setHidden(true);
        await waitForAsync(() => !lists(paired, 'Phone H'), 'the goodbye to arrive');
        quiet.fake.setHidden(false);
        await waitForAsync(() => lists(paired, 'Phone H'), 'it to come back');

        // Assert
        expect(idOf(paired, 'Phone H')).toBe(before);
        expect(lists(stranger, 'Phone H')).toBe(false);
    });

    it('keeps one row at a paired device when its page reloads without saying goodbye', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);
        const before = idOf(paired, 'Phone H');
        const rowsBefore = paired.rowCounts.length;

        // Act
        world.relays.cut('Phone H');
        const reloaded = world.addDevice('Phone H', {
            client: 'Phone H reloaded',
            sessionStore: quiet.sessionStore,
            visibility: 'paired',
            pairSecrets: [secret],
        });
        await joinAsync(world);
        await passAsync(world, 90_000);

        // Assert
        expect(idOf(paired, 'Phone H')).toBe(before);
        expect(paired.rowCounts.slice(rowsBefore).every(count => count <= 2)).toBe(true);
        expect(names(reloaded)).toEqual(['Laptop P', 'Tablet X']);
    });

    it('leaves no trace when it was visible to no one and asked nobody', async () => {
        // Arrange
        const world = createWorld();
        const other = world.addDevice('Laptop P');
        await waitForAsync(() => other.discovery.status() === 'listening', 'the other device to listen');
        const quiet = world.addDevice('Phone H', { visibility: 'none' });
        await joinAsync(world);
        const before = publishedCount(world);

        // Act
        quiet.discovery.stop();
        await settleAsync();

        // Assert
        expect(publishedCount(world)).toBe(before);
        expect(quiet.entries().some(entry => entry.msg === 'goodbye sent')).toBe(false);
    });

    it('ends the request it sent while visible to no one when its page hides', async () => {
        // Arrange
        const { world, stranger } = await createRoomAsync(createPairSecret());
        const quiet = world.addDevice('Phone H', { visibility: 'none' });
        await joinAsync(world);
        const { outcome, request } = await requestAsync(quiet, stranger);

        // Act
        quiet.fake.setHidden(true);
        await waitForAsync(() => stranger.ended.includes(request.requestId), 'the prompt to end');

        // Assert
        await expect(outcome).resolves.toEqual({ kind: 'canceled' });
        expect(quiet.entries().some(entry => entry.msg === 'goodbye sent')).toBe(true);
    });
});

describe('createDiscovery visibility: changing who sees it', () => {
    it('goes on as a new device when it hides from strangers, so nothing ties it to what they saw', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { pairSecrets: [secret] });
        await joinAsync(world);
        const seen = (await readRoomAsync(world)).find(event => event.fields.name === 'Phone H');
        const oldId = idOf(stranger, 'Phone H');
        const eventsBefore = publishedCount(world);

        // Act
        quiet.update({ visibility: 'paired' });
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the stranger to drop it');
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it again');
        const { outcome, request } = await requestAsync(quiet, stranger);
        await stranger.discovery.declineAsync(request.requestId);
        await outcome;
        await passAsync(world, 65_000);
        const later = (await readRoomAsync(world)).slice(eventsBefore);
        const goodbye = later[0];
        const afterGoodbye = JSON.stringify(later.slice(1).map(event => [event.publicKey, event.fields]));

        // Assert
        expect(seen?.fields.from).toBe(oldId);
        expect(goodbye).toMatchObject({ publicKey: seen?.publicKey, fields: { t: 'bye', from: oldId } });
        expect(afterGoodbye).not.toContain(oldId);
        expect(afterGoodbye).not.toContain(String(seen?.publicKey));
        expect(afterGoodbye).not.toContain(String(seen?.fields.key));
        expect(idOf(paired, 'Phone H')).not.toBe(oldId);
        expect(request.from.nearbyId).toBe(idOf(paired, 'Phone H'));
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(quiet.sessionStore.values.get('ether.nearby.identity')).toContain('"shownTo":"paired"');
    });

    it('keeps its row at a paired device when it becomes visible to everyone', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);
        const before = idOf(paired, 'Phone H');

        // Act
        quiet.update({ visibility: 'everyone' });
        await waitForAsync(() => lists(stranger, 'Phone H'), 'the stranger to list it');

        // Assert
        expect(idOf(paired, 'Phone H')).toBe(before);
        expect(idOf(stranger, 'Phone H')).toBe(before);
    });

    it('hides from everyone at once when it becomes visible to no one', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', { pairSecrets: [secret] });
        await joinAsync(world);

        // Act
        quiet.update({ visibility: 'none' });
        await waitForAsync(() => !lists(stranger, 'Phone H') && !lists(paired, 'Phone H'), 'both to drop it');
        await passAsync(world, 40_000);
        await settleAsync();

        // Assert
        expect(names(quiet)).toEqual(['Laptop P', 'Tablet X']);
        expect(lists(paired, 'Phone H')).toBe(false);
        expect(lists(stranger, 'Phone H')).toBe(false);
    });

    it('drops off a paired device’s list at once when that pairing is forgotten', async () => {
        // Arrange
        const kept = createPairSecret();
        const forgotten = createPairSecret();
        const world = createWorld();
        const keeper = world.addDevice('Laptop Kept', { pairSecrets: [kept] });
        const former = world.addDevice('Laptop Former', { pairSecrets: [forgotten] });
        const quiet = world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [kept, forgotten] });
        await waitForAsync(() => lists(keeper, 'Phone H') && lists(former, 'Phone H'), 'both to list it');
        const before = idOf(keeper, 'Phone H');

        // Act
        quiet.update({ pairSecrets: [kept] });
        await waitForAsync(() => !lists(former, 'Phone H'), 'the former pairing to drop it');
        await waitForAsync(() => lists(keeper, 'Phone H'), 'the kept pairing to list it again');
        await passAsync(world, 40_000);
        await settleAsync();

        // Assert
        expect(lists(former, 'Phone H')).toBe(false);
        expect(idOf(keeper, 'Phone H')).not.toBe(before);
    });

    it('shows up at a device once the two are paired, at its next presence', async () => {
        // Arrange
        const secret = createPairSecret();
        const world = createWorld();
        const other = world.addDevice('Laptop P');
        const quiet = world.addDevice('Phone H', { visibility: 'paired' });
        await waitForAsync(() => lists(quiet, 'Laptop P'), 'it to list the other device');
        await joinAsync(world);
        const before = lists(other, 'Phone H');

        // Act
        other.update({ pairSecrets: [secret] });
        quiet.update({ pairSecrets: [secret] });
        await waitForAsync(() => lists(other, 'Phone H'), 'the newly paired device to list it');

        // Assert
        expect(before).toBe(false);
        expect(names(other)).toEqual(['Phone H']);
    });
});

describe('createDiscovery visibility: everyone for ten minutes', () => {
    it('is listed by everyone for ten minutes, then only by its paired devices', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', {
            visibility: 'paired',
            everyoneUntil: world.minutesFromNow(10),
            pairSecrets: [secret],
        });
        await joinAsync(world);
        const during = [lists(paired, 'Phone H'), lists(stranger, 'Phone H')];

        // Act
        await passAsync(world, 9 * MINUTE, 15_000);
        const nearTheEnd = [lists(paired, 'Phone H'), lists(stranger, 'Phone H')];
        await passAsync(world, MINUTE, 5000);
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the stranger to drop it');
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');
        await passAsync(world, 40_000);
        await settleAsync();

        // Assert
        expect(during).toEqual([true, true]);
        expect(nearTheEnd).toEqual([true, true]);
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(lists(paired, 'Phone H')).toBe(true);
        expect(quiet.entries().map(entry => entry.msg)).toContain('visible to paired devices');
    });

    it('goes back to no one when that is what it was', async () => {
        // Arrange
        const { world, stranger } = await createRoomAsync(createPairSecret());
        world.addDevice('Phone H', { visibility: 'none', everyoneUntil: world.minutesFromNow(10) });
        await joinAsync(world);
        const during = lists(stranger, 'Phone H');

        // Act
        await passAsync(world, 10 * MINUTE + 5000, 15_000);
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the stranger to drop it');

        // Assert
        expect(during).toBe(true);
        expect(lists(stranger, 'Phone H')).toBe(false);
    });

    it('keeps the window across a reload: the same row until it ends, then gone', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const everyoneUntil = world.minutesFromNow(10);
        const quiet = world.addDevice('Phone H', { visibility: 'paired', everyoneUntil, pairSecrets: [secret] });
        await joinAsync(world);
        const before = idOf(stranger, 'Phone H');
        await passAsync(world, 2 * MINUTE, 15_000);

        // Act
        world.relays.cut('Phone H');
        world.addDevice('Phone H', {
            client: 'Phone H reloaded',
            sessionStore: quiet.sessionStore,
            visibility: 'paired',
            everyoneUntil,
            pairSecrets: [secret],
        });
        await joinAsync(world);
        await passAsync(world, 2 * MINUTE, 15_000);
        const afterReload = idOf(stranger, 'Phone H');
        await passAsync(world, 6 * MINUTE + 5000, 15_000);
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the stranger to drop it');
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');

        // Assert
        expect(afterReload).toBe(before);
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(idOf(paired, 'Phone H')).not.toBe(before);
    });

    it('lets a request that is open when the window ends run on, and hides only afterwards', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', {
            visibility: 'paired',
            everyoneUntil: world.minutesFromNow(10),
            pairSecrets: [secret],
        });
        await joinAsync(world);
        await passAsync(world, 9 * MINUTE + 30_000, 15_000);
        const { outcome, request } = await requestAsync(stranger, quiet);

        // Act
        await passAsync(world, 30_000);
        const isOpenAfterTheEnd = !quiet.ended.includes(request.requestId) && lists(stranger, 'Phone H');
        await quiet.discovery.acceptAsync(request.requestId, ANSWER);
        const result = await outcome;
        await passAsync(world, 15_000);
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the stranger to drop it');
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');

        // Assert
        expect(isOpenAfterTheEnd).toBe(true);
        expect(result).toEqual({ kind: 'accepted', answerCode: ANSWER });
        expect(lists(stranger, 'Phone H')).toBe(false);
    });

    it('is not announced to everyone again when the window ended while its page was hidden', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, paired, stranger } = await createRoomAsync(secret);
        const quiet = world.addDevice('Phone H', {
            visibility: 'paired',
            everyoneUntil: world.minutesFromNow(10),
            pairSecrets: [secret],
        });
        await joinAsync(world);
        const before = idOf(stranger, 'Phone H');
        quiet.fake.setHidden(true);
        await waitForAsync(() => !lists(stranger, 'Phone H'), 'the goodbye to arrive');
        await passAsync(world, 11 * MINUTE, 30_000);
        const eventsBefore = publishedCount(world);

        // Act
        quiet.fake.setHidden(false);
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');
        await joinAsync(world);
        const later = (await readRoomAsync(world)).slice(eventsBefore);

        // Assert
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(idOf(paired, 'Phone H')).not.toBe(before);
        expect(JSON.stringify(later.map(event => event.fields))).not.toContain('Phone H');
        expect(JSON.stringify(later.map(event => event.fields))).not.toContain(before);
    });
});

describe('createDiscovery visibility: other builds and strangers', () => {
    it('never reaches a build that subscribes to the room’s first kind only', async () => {
        // Arrange
        const secret = createPairSecret();
        const world = createWorld();
        const room = await deriveRoomAsync(HOME);
        const received: RelayEventShape[] = [];
        const socket = world.relays.socketFactory('Older build')(RELAYS[0] ?? '', {
            onOpen: () => undefined,
            onClose: () => undefined,
            onMessage: data => {
                const frame = typeof data === 'string' ? (JSON.parse(data) as unknown[]) : [];
                if (frame[0] === 'EVENT') {
                    received.push(frame[2] as RelayEventShape);
                }
            },
        });
        await settleAsync();
        socket.send(JSON.stringify(['REQ', 'older', { 'kinds': [NEARBY_EVENT_KIND], '#x': [room.tag] }]));
        const paired = world.addDevice('Laptop P', { pairSecrets: [secret] });

        // Act
        world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);
        await passAsync(world, 65_000);
        await waitForAsync(() => lists(paired, 'Phone H'), 'the paired device to list it');
        const quietEvents = (world.relays.relays[0]?.published ?? []).filter(event => event.kind === QUIET_EVENT_KIND);

        // Assert
        expect(quietEvents.length).toBeGreaterThan(2);
        expect(received.length).toBeGreaterThan(0);
        expect(received.every(event => event.kind === NEARBY_EVENT_KIND)).toBe(true);
    });

    it('hears presence sealed for others without a warning, a drop or a row', async () => {
        // Arrange
        const secret = createPairSecret();
        const { world, stranger } = await createRoomAsync(secret);

        // Act
        world.addDevice('Phone H', { visibility: 'paired', pairSecrets: [secret] });
        await joinAsync(world);
        await passAsync(world, 3 * MINUTE, 15_000);
        await settleAsync();
        const troubles = stranger.entries().filter(entry => entry.level === 'warn' || entry.level === 'error');

        // Assert
        expect(lists(stranger, 'Phone H')).toBe(false);
        expect(troubles.map(entry => entry.msg)).toEqual([]);
    });
});
