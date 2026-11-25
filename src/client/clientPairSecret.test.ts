import { afterEach, describe, expect, it } from 'vitest';
import { createPairSecret, isPairSecret } from '../core/pairSecret.js';
import { createTestDeviceAsync, pairAsync, waitForAsync } from './clientHarness.js';
import type { TestDevice } from './clientHarness.js';
import { createFakeNetworkHub } from './fakeNetwork.js';
import type { FakeNetworkHub } from './fakeNetwork.js';

// The pair secret (core/pairSecret.ts): agreed over the connection, kept with the session on both devices,
// and forgotten with it.

const devices: TestDevice[] = [];

afterEach(() => {
    for (const device of devices.splice(0)) {
        device.client.dispose();
    }
});

async function deviceAsync(hub: FakeNetworkHub, name: string): Promise<TestDevice> {
    const device = await createTestDeviceAsync(hub, { name });
    devices.push(device);

    return device;
}

// The secret a device keeps for its one session, straight from its storage.
async function storedSecretAsync(device: TestDevice): Promise<string | undefined> {
    const sessions = await device.storage.listSessionsAsync();

    return sessions[0]?.pairSecret;
}

// Pairs and waits until the device that answered has kept the secret too.
async function pairWithSecretAsync(offerer: TestDevice, answerer: TestDevice): Promise<string> {
    await pairAsync(offerer, answerer);
    let secret: string | undefined;
    await waitForAsync(async () => {
        secret = await storedSecretAsync(offerer);

        return secret != null && await storedSecretAsync(answerer) === secret;
    }, 3000, 'both devices to keep the pair secret');

    return secret ?? '';
}

// Makes the device at `index` (0 for the first created) say hello as a build that keeps no pair secrets.
function asOlderBuild(hub: FakeNetworkHub, index: number): void {
    hub.intercept(traffic => {
        const isOlderHello = traffic.kind === 'message'
            && traffic.message.t === 'hello'
            && traffic.from.index === index;

        return isOlderHello ? { message: { ...traffic.message, pair: undefined } } : undefined;
    });
}

function countPairSecretMessages(hub: FakeNetworkHub): { readonly count: () => number } {
    let count = 0;
    hub.intercept(traffic => {
        if (traffic.kind === 'message' && traffic.message.t === 'pair-secret') {
            count++;
        }

        return undefined;
    });

    return { count: () => count };
}

describe('the pair secret', () => {
    it('is agreed when two devices connect, kept by both, and never listed or logged', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const events = { alice: 0, bob: 0 };
        alice.client.on('paired-devices', () => events.alice++);
        bob.client.on('paired-devices', () => events.bob++);

        // Act
        const secret = await pairWithSecretAsync(alice, bob);
        const listed = await alice.client.listSessionsAsync();
        const session = await alice.client.getSessionAsync(alice.client.peer?.sessionId ?? '');
        const logs = [alice, bob].flatMap(device => device.memory.entries()).map(entry => JSON.stringify(entry));

        // Assert
        expect(isPairSecret(secret)).toBe(true);
        expect(await alice.client.listPairSecretsAsync()).toEqual([secret]);
        expect(await bob.client.listPairSecretsAsync()).toEqual([secret]);
        expect(events).toEqual({ alice: 1, bob: 1 });
        expect(JSON.stringify(listed)).not.toContain(secret);
        expect(listed[0]).not.toHaveProperty('pairSecret');
        expect(session).not.toHaveProperty('pairSecret');
        expect(logs.some(line => line.includes(secret))).toBe(false);
        expect(logs.some(line => line.includes('pair secret agreed with Bob'))).toBe(true);
    });

    it('stays the same when the two connect again, whichever makes the offer', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const first = await pairWithSecretAsync(alice, bob);
        const sent = countPairSecretMessages(hub);
        let changes = 0;
        alice.client.on('paired-devices', () => changes++);

        // Act
        await alice.client.disconnectAsync();
        const again = await pairWithSecretAsync(alice, bob);
        await bob.client.disconnectAsync();
        const swapped = await pairWithSecretAsync(bob, alice);

        // Assert
        expect(again).toBe(first);
        expect(swapped).toBe(first);
        expect(sent.count()).toBe(2);
        expect(changes).toBe(0);
    });

    it('is made anew by the device that offers after it cleared the session, and replaces the other’s', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const first = await pairWithSecretAsync(alice, bob);
        const sessionId = alice.client.peer?.sessionId ?? '';
        await alice.client.disconnectAsync();
        await alice.client.clearSessionAsync(sessionId);
        const afterClear = await alice.client.listPairSecretsAsync();

        // Act
        const second = await pairWithSecretAsync(alice, bob);

        // Assert
        expect(afterClear).toEqual([]);
        expect(isPairSecret(second)).toBe(true);
        expect(second).not.toBe(first);
        expect(await bob.client.listPairSecretsAsync()).toEqual([second]);
    });

    it('comes back from the device that offers to the one that cleared its session', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const first = await pairWithSecretAsync(alice, bob);
        const sessionId = bob.client.peer?.sessionId ?? '';
        await alice.client.disconnectAsync();
        await bob.client.clearSessionAsync(sessionId);

        // Act
        const second = await pairWithSecretAsync(alice, bob);

        // Assert
        expect(second).toBe(first);
    });

    it('is not sent to a peer on an older build, and none is kept for it', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        asOlderBuild(hub, 1);
        const sent = countPairSecretMessages(hub);

        // Act
        await pairAsync(alice, bob);
        await hub.settleAsync();

        // Assert
        expect(sent.count()).toBe(0);
        expect(await alice.client.listPairSecretsAsync()).toEqual([]);
        expect(await bob.client.listPairSecretsAsync()).toEqual([]);
        expect(alice.client.peer?.name).toBe('Bob');
        const entries = [alice, bob].flatMap(device => device.memory.entries());
        expect(entries.some(entry => entry.level === 'error')).toBe(false);
    });

    it('is not kept when the peer that offers runs an older build and sends none', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        asOlderBuild(hub, 0);
        hub.intercept(traffic => (traffic.kind === 'message' && traffic.message.t === 'pair-secret'
            ? 'drop'
            : undefined));

        // Act
        await pairAsync(alice, bob);
        await hub.settleAsync();

        // Assert
        expect(await bob.client.listPairSecretsAsync()).toEqual([]);
        expect(bob.client.peer?.name).toBe('Alice');
    });

    it('is taken from the device that made the offer only', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const secret = await pairWithSecretAsync(alice, bob);
        const forged = createPairSecret();
        hub.intercept(traffic => (traffic.kind === 'message' && traffic.message.t === 'name' && traffic.from.index === 1
            ? { message: { t: 'pair-secret', secret: forged } }
            : undefined));

        // Act
        await bob.client.renameAsync('Bobby');
        await hub.settleAsync();

        // Assert
        expect(await alice.client.listPairSecretsAsync()).toEqual([secret]);
    });

    it('goes with its session, and with all data', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        await pairWithSecretAsync(alice, bob);
        const sessionId = alice.client.peer?.sessionId ?? '';
        await alice.client.disconnectAsync();
        const events = { alice: 0, bob: 0 };
        alice.client.on('paired-devices', () => events.alice++);
        bob.client.on('paired-devices', () => events.bob++);

        // Act
        await alice.client.clearSessionAsync(sessionId);
        await bob.client.clearAllAsync();

        // Assert
        expect(await alice.client.listPairSecretsAsync()).toEqual([]);
        expect(await bob.client.listPairSecretsAsync()).toEqual([]);
        expect(events).toEqual({ alice: 1, bob: 1 });
    });

    it('stays through Start fresh and through clearing the session’s files', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const secret = await pairWithSecretAsync(alice, bob);
        const sessionId = alice.client.peer?.sessionId ?? '';

        // Act
        await alice.client.startFreshAsync(sessionId);
        await hub.settleAsync();
        await bob.client.clearSessionFilesAsync(sessionId, { scope: 'all' });

        // Assert
        expect(await alice.client.listPairSecretsAsync()).toEqual([secret]);
        expect(await bob.client.listPairSecretsAsync()).toEqual([secret]);
    });

    it('lists the secrets of the paired devices, the most recently connected first', async () => {
        // Arrange
        const hub = createFakeNetworkHub();
        const alice = await deviceAsync(hub, 'Alice');
        const bob = await deviceAsync(hub, 'Bob');
        const carol = await deviceAsync(hub, 'Carol');
        await pairWithSecretAsync(alice, bob);
        const withBob = (await bob.client.listPairSecretsAsync())[0];
        await alice.client.disconnectAsync();
        await new Promise(resolve => setTimeout(resolve, 5));
        await pairAsync(alice, carol);
        const hasCarolSecretAsync = async (): Promise<boolean> => {
            const secrets = await carol.client.listPairSecretsAsync();

            return secrets.length === 1;
        };
        await waitForAsync(hasCarolSecretAsync, 3000, 'Carol’s secret');
        const withCarol = (await carol.client.listPairSecretsAsync())[0];

        // Act
        const secrets = await alice.client.listPairSecretsAsync();

        // Assert
        expect(secrets).toEqual([withCarol, withBob]);
        expect(withCarol).not.toBe(withBob);
    });
});
