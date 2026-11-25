import { describe, expect, it } from 'vitest';
import { createNotificationSound } from './notificationSound.js';
import type { SoundContext } from './notificationSound.js';

interface FakeSoundContext extends SoundContext {
    readonly frequencies: number[];
    readonly silentSamples: number;
    readonly resumed: number;
    readonly isClosed: boolean;
}

// A Web Audio stand-in that records the tones a sound starts, suspended until resumed, as a page before its first tap.
function createFakeContext(): FakeSoundContext {
    const frequencies: number[] = [];
    let state: AudioContextState = 'suspended';
    let resumed = 0;
    let silentSamples = 0;
    let isClosed = false;
    const param = (): AudioParam => ({
        value: 0,
        setValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
    }) as unknown as AudioParam;
    const node = <T>(extra: object): T => ({ connect: (next: unknown) => next, ...extra }) as T;

    return {
        get frequencies() {
            return frequencies;
        },
        get resumed() {
            return resumed;
        },
        get silentSamples() {
            return silentSamples;
        },
        get isClosed() {
            return isClosed;
        },
        get state() {
            return state;
        },
        currentTime: 0,
        destination: node<AudioDestinationNode>({}),
        resume: async () => {
            resumed++;
            state = 'running';
        },
        close: async () => {
            isClosed = true;
            state = 'closed';
        },
        createGain: () => node<GainNode>({ gain: param() }),
        createBuffer: () => ({}) as AudioBuffer,
        createBufferSource: () => node<AudioBufferSourceNode>({
            buffer: null,
            start: () => {
                silentSamples++;
            },
        }),
        createOscillator: () => {
            const frequency = param();
            frequency.setValueAtTime = (value: number) => {
                frequencies.push(Math.round(value));

                return frequency;
            };

            return node<OscillatorNode>({ type: 'sine', frequency, start: () => undefined, stop: () => undefined });
        },
    } as FakeSoundContext;
}

async function unlockedAsync(options: { isEnabled?: () => boolean; now?: () => number } = {}) {
    const context = createFakeContext();
    const sound = createNotificationSound({
        isEnabled: options.isEnabled ?? (() => true),
        createContext: () => context,
        ...(options.now == null ? {} : { now: options.now }),
    });
    sound.unlock();
    await Promise.resolve();

    return { context, sound };
}

describe('createNotificationSound', () => {
    it('plays Halo, a C, E and G together, once the page has been touched', async () => {
        // Arrange
        const { context, sound } = await unlockedAsync();

        // Act
        sound.play();

        // Assert
        expect(context.resumed).toBe(1);
        expect(context.frequencies).toEqual([523, 659, 784]);
    });

    it('plays one silent sample in the unlocking tap, which older iPhones need, and none once unlocked', async () => {
        // Arrange
        const { context, sound } = await unlockedAsync();

        // Act
        sound.unlock();

        // Assert
        expect(context.silentSamples).toBe(1);
    });

    it('stays silent before the first tap, as browsers require', () => {
        // Arrange
        const context = createFakeContext();
        const sound = createNotificationSound({ isEnabled: () => true, createContext: () => context });

        // Act
        sound.play();

        // Assert
        expect(context.frequencies).toEqual([]);
    });

    it('stays silent while Sounds is off', async () => {
        // Arrange
        const { context, sound } = await unlockedAsync({ isEnabled: () => false });

        // Act
        sound.play();

        // Assert
        expect(context.frequencies).toEqual([]);
    });

    it('makes one sound for a burst of events, and plays again after a second', async () => {
        // Arrange
        let time = 10_000;
        const { context, sound } = await unlockedAsync({ now: () => time });

        // Act
        sound.play();
        time += 400;
        sound.play();
        time += 700;
        sound.play();

        // Assert
        expect(context.frequencies).toEqual([523, 659, 784, 523, 659, 784]);
    });

    it('does nothing where the browser has no Web Audio', () => {
        // Arrange
        const sound = createNotificationSound({ isEnabled: () => true, createContext: () => undefined });

        // Act & Assert
        expect(() => {
            sound.unlock();
            sound.play();
            sound.dispose();
        }).not.toThrow();
    });

    it('closes its audio when disposed', async () => {
        // Arrange
        const { context, sound } = await unlockedAsync();

        // Act
        sound.dispose();
        await Promise.resolve();

        // Assert
        expect(context.isClosed).toBe(true);
    });
});
