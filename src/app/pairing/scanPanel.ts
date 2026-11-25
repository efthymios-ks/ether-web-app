import type { AppContext, QrScannerHandle } from '../appContext.js';
import { h, setTranslation } from '../dom.js';
import { ICONS } from '../icons.js';
import type { TranslationKey, TranslationText } from '../localization/translationTypes.js';
import type { CameraLease } from './cameraHub.js';

// UI-04: the camera view, rear camera on phones, torch where the track supports it.
// Layout changes on rotation are CSS only, so the stream never restarts (UI-05).

export type ScanState = 'starting' | 'live' | 'unavailable';

export interface ScanPanelOptions {
    // The camera view's name for screen readers.
    readonly label: TranslationText;
    readonly onCode: (text: string) => void;
}

export interface ScanPanel {
    readonly element: HTMLElement;
    readonly state: ScanState;
    startAsync(): Promise<void>;
    // No camera on this device: the paste box below takes over (HS-09).
    showUnavailable(message: TranslationText): void;
    // Stops decoding but keeps the camera on, e.g. while gathering needs it (HS-05).
    pause(): void;
    resume(): void;
    dispose(): void;
}

const REPEAT_WINDOW_MS = 2500;

interface CameraProblem {
    readonly names: readonly string[];
    readonly message: TranslationKey;
}

const CAMERA_ERRORS: readonly CameraProblem[] = [
    { names: ['NotAllowedError', 'SecurityError'], message: 'pairing.camera.blocked' },
    {
        names: ['NotFoundError', 'OverconstrainedError', 'DevicesNotFoundError'],
        message: 'pairing.camera.notFound',
    },
    { names: ['NotReadableError', 'AbortError'], message: 'pairing.camera.busy' },
];

export function createScanPanel(context: AppContext, options: ScanPanelOptions): ScanPanel {
    const plan = context.platform.cameraPlan();
    const video = h('video', {
        class: 'scan-video',
        attrs: { 'playsinline': true, 'muted': true, 'autoplay': true, 'aria-hidden': 'true' },
    });
    video.muted = true;
    const status = h('p', {
        class: 'scan-status',
        translation: 'pairing.camera.starting',
        attrs: { role: 'status' },
    });
    const torch = h('button', {
        class: 'icon-button scan-torch',
        html: ICONS.torch,
        attrs: { 'type': 'button', 'aria-pressed': 'false', 'hidden': true },
        translatedAttrs: { 'aria-label': 'pairing.camera.torch', 'data-tooltip': 'pairing.camera.torch' },
    });
    const frame = h('div', {
        class: 'scan-frame',
        dataset: { state: 'starting', facing: plan.preferRear ? 'environment' : 'user' },
        attrs: { role: 'group' },
        translatedAttrs: { 'aria-label': options.label },
        children: [
            video,
            h('div', { class: 'scan-viewfinder', attrs: { 'aria-hidden': 'true' } }),
            status,
            torch,
        ],
    });
    let state: ScanState = 'starting';
    let lease: CameraLease | undefined;
    let scanner: QrScannerHandle | undefined;
    let isDisposed = false;
    let isPaused = false;
    let lastCode: { text: string; at: number } | undefined;

    const setState = (next: ScanState, message: TranslationText): void => {
        state = next;
        frame.dataset.state = next;
        setTranslation(status, message);
    };

    const onCode = (text: string): void => {
        const now = Date.now();
        if (isPaused || (lastCode?.text === text && now - lastCode.at < REPEAT_WINDOW_MS)) {
            return;
        }

        lastCode = { text, at: now };
        options.onCode(text);
    };

    const toggleTorchAsync = async (): Promise<void> => {
        const isOn = torch.getAttribute('aria-pressed') !== 'true';
        try {
            await lease?.session.setTorchAsync(isOn);
            torch.setAttribute('aria-pressed', String(isOn));
        } catch {
            context.dialogs.toast({ key: 'pairing.camera.torchFailed' }, { tone: 'warn' });
        }
    };

    torch.addEventListener('click', () => {
        void toggleTorchAsync();
    });

    const startAsync = async (): Promise<void> => {
        if (lease != null || isDisposed) {
            return;
        }

        setState('starting', 'pairing.camera.starting');
        try {
            const acquired = await context.camera.acquireAsync(plan.constraints);
            if (isDisposed) {
                acquired.release();

                return;
            }

            lease = acquired;
            video.srcObject = acquired.session.stream;
            try {
                await video.play();
            } catch {
                // Autoplay rules: the muted inline stream usually plays; decoding works on paused frames too.
            }

            scanner = context.services.createScanner({ video, onCode, logger: context.logger });
            scanner.start();
            torch.hidden = !acquired.session.torchSupported;
            setState('live', 'pairing.camera.live');
            context.logger.info('pair', 'scanner started', { torch: acquired.session.torchSupported });
        } catch (error) {
            const name = error instanceof Error ? error.name : '';
            const message = CAMERA_ERRORS.find(item => item.names.includes(name))?.message
                ?? 'pairing.camera.failed';
            setState('unavailable', message);
            context.logger.info('pair', 'camera unavailable for scanning', { error: name });
        }
    };

    return {
        element: frame,
        get state() {
            return state;
        },
        startAsync,
        showUnavailable: message => setState('unavailable', message),
        pause: () => {
            isPaused = true;
        },
        resume: () => {
            isPaused = false;
            lastCode = undefined;
        },
        dispose: () => {
            isDisposed = true;
            scanner?.stop();
            scanner = undefined;
            video.srcObject = null;
            lease?.release();
            lease = undefined;
        },
    };
}
