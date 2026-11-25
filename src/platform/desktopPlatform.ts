import type { DevicePlatform, OS } from '../core/deviceInfo.js';
import { BasePlatform, COMMON_FAILURE_HINTS, FILES_PICKER } from './basePlatform.js';
import type { CameraPlan, Hint, InstallMethod, PickerButton } from './platform.js';

const DESKTOP_PLATFORMS: Readonly<Partial<Record<OS, DevicePlatform>>> = Object.freeze({
    Windows: 'Windows',
    macOS: 'Mac',
    Linux: 'Linux',
    ChromeOS: 'ChromeOS',
});

// Desktop browsers (Windows, macOS, Linux, ChromeOS): Files and Folder pickers,
// and pasting codes when there is no camera.
export class DesktopPlatform extends BasePlatform {
    readonly kind = 'desktop';

    override devicePlatform(): DevicePlatform {
        return DESKTOP_PLATFORMS[this.info.os] ?? super.devicePlatform();
    }

    // A desktop file dialog already shows photos and videos, so Files and Folder are all it needs.
    override pickerButtons(): readonly PickerButton[] {
        return [FILES_PICKER, ...this.folderPickers()];
    }

    override cameraPlan(): CameraPlan {
        return { constraints: {}, preferRear: false };
    }

    // Most desktops have no camera; skip the permission prompt when none is attached.
    override async exposeLocalIpsAsync(): Promise<(() => void) | null> {
        const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
        if (!devices.some(device => device.kind === 'videoinput')) {
            return null;
        }

        return super.exposeLocalIpsAsync();
    }

    override pairingFailureHints(): readonly Hint[] {
        return [
            ...COMMON_FAILURE_HINTS,
            { id: 'firewall', title: 'pairing.hints.firewallTitle', text: 'pairing.hints.firewallText' },
            {
                id: 'local-network',
                title: 'pairing.hints.localNetworkTitle',
                text: 'pairing.hints.localNetworkDesktopText',
            },
        ];
    }

    override installMethod(): InstallMethod {
        return this.info.installed || this.info.engine !== 'Blink' ? 'none' : 'prompt';
    }
}
