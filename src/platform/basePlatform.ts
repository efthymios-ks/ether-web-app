import type { TranslationKey } from '../app/localization/translationTypes.js';
import { defaultDeviceName, fallbackPlatform } from '../core/deviceInfo.js';
import type { DeviceInfo, DevicePlatform } from '../core/deviceInfo.js';
import type { Settings } from '../core/settings.js';
import { supportsDirectoryPicker } from './features.js';
import type {
    CameraPlan,
    Hint,
    InstallMethod,
    PickerButton,
    Platform,
    PlatformKind,
} from './platform.js';

const MEDIA_PICKER: PickerButton = Object.freeze({
    kind: 'media',
    label: 'transfers.pickers.media',
    accept: 'image/*,video/*',
    multiple: true,
    directory: false,
});

export const FILES_PICKER: PickerButton = Object.freeze({
    kind: 'files',
    label: 'transfers.pickers.files',
    accept: '',
    multiple: true,
    directory: false,
});

const FOLDER_PICKER: PickerButton = Object.freeze({
    kind: 'folder',
    label: 'transfers.pickers.folder',
    accept: '',
    multiple: true,
    directory: true,
});

// HS-10: causes every platform shares.
export const COMMON_FAILURE_HINTS: readonly Hint[] = Object.freeze([
    { id: 'isolation', title: 'pairing.hints.isolationTitle', text: 'pairing.hints.isolationText' },
    { id: 'same-network', title: 'pairing.hints.sameNetworkTitle', text: 'pairing.hints.sameNetworkText' },
    { id: 'vpn', title: 'pairing.hints.vpnTitle', text: 'pairing.hints.vpnText' },
    { id: 'browsers', title: 'pairing.hints.browsersTitle', text: 'pairing.hints.browsersText' },
]);

export abstract class BasePlatform implements Platform {
    abstract readonly kind: PlatformKind;

    constructor(readonly info: DeviceInfo) {}

    // An unknown system still says what kind of device it is.
    devicePlatform(): DevicePlatform {
        return fallbackPlatform(this.info.deviceType);
    }

    get suspendsInBackground(): boolean {
        return false;
    }

    get takesSharedFiles(): boolean {
        return true;
    }

    pickerButtons(): readonly PickerButton[] {
        return [MEDIA_PICKER, FILES_PICKER, ...this.folderPickers()];
    }

    // PK-03: the Folder button, where supportsDirectoryPicker allows it.
    protected folderPickers(): readonly PickerButton[] {
        return supportsDirectoryPicker(this.info) ? [FOLDER_PICKER] : [];
    }

    cameraPlan(): CameraPlan {
        return { constraints: { facingMode: { ideal: 'environment' } }, preferRear: true };
    }

    pairingFailureHints(): readonly Hint[] {
        return COMMON_FAILURE_HINTS;
    }

    systemCameraNote(): TranslationKey | undefined {
        return undefined;
    }

    async exposeLocalIpsAsync(): Promise<(() => void) | null> {
        if (!this.info.capabilities.camera) {
            return null;
        }

        try {
            const constraints = { video: this.cameraPlan().constraints, audio: false };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);

            return () => {
                for (const track of stream.getTracks()) {
                    track.stop();
                }
            };
        } catch {
            // Denied or no camera: the network continues with .local names.
            return null;
        }
    }

    transferBackgroundWarning(): TranslationKey | undefined {
        return undefined;
    }

    installMethod(): InstallMethod {
        return this.info.installed ? 'none' : 'prompt';
    }

    installSteps(): readonly TranslationKey[] {
        return [];
    }

    preventTouchZoom(_target: Document): () => void {
        return () => undefined;
    }

    identityNote(): TranslationKey | undefined {
        return undefined;
    }

    settingDefaults(): Partial<Settings> {
        return { deviceName: defaultDeviceName() };
    }

    inAppBrowserNote(): TranslationKey | undefined {
        return this.info.inAppBrowser ? 'notices.inApp.browser' : undefined;
    }

    pasteShortcutHint(): TranslationKey {
        if (this.info.deviceType !== 'desktop') {
            return 'pairing.pasteHints.phone';
        }

        return this.info.os === 'macOS' ? 'pairing.pasteHints.mac' : 'pairing.pasteHints.desktop';
    }
}
