import type { Logger } from '../../core/logger.js';

// Ether's one notification sound, Halo: a soft three-note chord (C5, E5, G5) that blooms and fades in under a second.
// It is made with Web Audio, so there is no audio file to load or license. Browsers let a page make sound only after
// a tap or key press, and the iPhone's silent switch mutes it, as a notification sound should be.
export interface NotificationSound {
    // Plays unless sounds are off, the page hasn't been touched yet, or a sound played within the last second.
    play(): void;
    // Lets sound play from now on, or again after the system paused it; call it from a tap or key press.
    unlock(): void;
    dispose(): void;
}

export type SoundContext = Pick<
    AudioContext,
    | 'currentTime'
    | 'state'
    | 'destination'
    | 'resume'
    | 'close'
    | 'createOscillator'
    | 'createGain'
    | 'createBuffer'
    | 'createBufferSource'
>;

export interface NotificationSoundOptions {
    // The Sounds setting.
    isEnabled(): boolean;
    // Undefined where the browser has no Web Audio.
    readonly createContext?: () => SoundContext | undefined;
    readonly now?: () => number;
    // What became of each unlock and each sound, for the log viewer (?debug=1).
    readonly logger?: Logger;
}

interface HaloTone {
    readonly hertz: number;
    readonly start: number;
    readonly level: number;
}

const HALO: readonly HaloTone[] = Object.freeze([
    { hertz: 523.25, start: 0, level: 0.32 },
    { hertz: 659.25, start: 0.03, level: 0.28 },
    { hertz: 783.99, start: 0.06, level: 0.26 },
]);
const TONE_SECONDS = 0.9;
const ATTACK_SECONDS = 0.03;
// Exponential ramps can't reach 0, so a tone starts and ends at this level.
const SILENT = 0.0001;
const VOLUME = 0.3;
// A burst of events (several files failing at once) makes one sound.
const MIN_GAP_MS = 1000;

export function createNotificationSound(options: NotificationSoundOptions): NotificationSound {
    const createContext = options.createContext ?? createBrowserContext;
    const now = options.now ?? (() => performance.now());
    const logger = options.logger;
    let context: SoundContext | undefined;
    let lastPlayedAt = Number.NEGATIVE_INFINITY;

    return {
        play: () => {
            if (!options.isEnabled()) {
                logger?.debug('app', 'sound not played: Sounds is off');

                return;
            }

            if (context == null || context.state !== 'running') {
                logger?.info('app', `sound not played: audio is ${context?.state ?? 'not unlocked by a tap yet'}`);

                return;
            }

            const time = now();
            if (time - lastPlayedAt < MIN_GAP_MS) {
                logger?.debug('app', 'sound not played: one played less than a second ago');

                return;
            }

            logger?.info('app', 'sound played');

            lastPlayedAt = time;
            const output = context.createGain();
            output.gain.value = VOLUME;
            output.connect(context.destination);
            const start = context.currentTime + 0.02;
            for (const tone of HALO) {
                const oscillator = context.createOscillator();
                const envelope = context.createGain();
                const toneStart = start + tone.start;
                oscillator.type = 'sine';
                oscillator.frequency.setValueAtTime(tone.hertz, toneStart);
                envelope.gain.setValueAtTime(SILENT, toneStart);
                envelope.gain.exponentialRampToValueAtTime(tone.level, toneStart + ATTACK_SECONDS);
                envelope.gain.exponentialRampToValueAtTime(SILENT, toneStart + TONE_SECONDS);
                oscillator.connect(envelope).connect(output);
                oscillator.start(toneStart);
                oscillator.stop(toneStart + TONE_SECONDS + 0.05);
            }
        },
        unlock: () => {
            if (context == null) {
                context = createContext();
                const created = context == null ? 'this browser has no Web Audio' : `audio created, ${context.state}`;
                logger?.info('app', `sound: ${created}`);
            }

            if (context == null || context.state === 'running' || context.state === 'closed') {
                return;
            }

            const resuming = context;
            resuming.resume()
                .then(() => logger?.info('app', `sound unlocked: audio is ${resuming.state}`))
                .catch((error: unknown) => {
                    logger?.warn('app', 'sound: audio could not be unlocked', { error: String(error) });
                });
            // Older iPhones unlock audio only once something has played inside the tap: one silent sample.
            const silence = context.createBufferSource();
            silence.buffer = context.createBuffer(1, 1, 22_050);
            silence.connect(context.destination);
            silence.start(0);
        },
        dispose: () => {
            context?.close().catch(() => undefined);
            context = undefined;
        },
    };
}

// For tests and for pages that make no sound.
export const SILENT_SOUND: NotificationSound = Object.freeze({
    play: () => undefined,
    unlock: () => undefined,
    dispose: () => undefined,
});

function createBrowserContext(): SoundContext | undefined {
    const constructor = globalThis.AudioContext
        ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    return constructor == null ? undefined : new constructor();
}
