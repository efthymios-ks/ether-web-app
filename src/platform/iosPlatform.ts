import type { TranslationKey } from '../app/localization/translationTypes.js';
import type { DevicePlatform } from '../core/deviceInfo.js';
import { BasePlatform } from './basePlatform.js';
import type { InstallMethod } from './platform.js';

// iPhone and iPad: every browser is WebKit, WebRTC stops in the background,
// and Safari and the home-screen app keep separate storage.
export class IosPlatform extends BasePlatform {
    readonly kind = 'ios';

    // An iPad on iPadOS 13+ sends a Mac user agent; detection already told it apart by its touch points.
    override devicePlatform(): DevicePlatform {
        return this.info.os === 'iPadOS' ? 'iPad' : 'iPhone';
    }

    override get suspendsInBackground(): boolean {
        return true;
    }

    // Safari has no share_target, in a tab or on the Home Screen, so nothing is ever shared into the app here.
    override get takesSharedFiles(): boolean {
        return false;
    }

    override systemCameraNote(): TranslationKey | undefined {
        return this.info.installed ? 'pairing.answer.systemCameraIos' : undefined;
    }

    override transferBackgroundWarning(): TranslationKey | undefined {
        return 'notices.keepOpenIos';
    }

    override installMethod(): InstallMethod {
        return this.info.installed ? 'none' : 'instructions';
    }

    override installSteps(): readonly TranslationKey[] {
        return [
            'notices.install.iosShare',
            'notices.install.iosAddToHomeScreen',
            'notices.install.iosOpenFromHomeScreen',
        ];
    }

    // Safari ignores user-scalable=no; its own gesture events and two-finger moves are cancelled instead.
    override preventTouchZoom(target: Document): () => void {
        const cancel = (event: Event): void => event.preventDefault();
        const cancelPinch = (event: TouchEvent): void => {
            if (event.touches.length > 1) {
                event.preventDefault();
            }
        };
        const gestureEvents = ['gesturestart', 'gesturechange', 'gestureend'];
        for (const name of gestureEvents) {
            target.addEventListener(name, cancel, { passive: false });
        }

        target.addEventListener('touchmove', cancelPinch, { passive: false });

        return () => {
            for (const name of gestureEvents) {
                target.removeEventListener(name, cancel);
            }

            target.removeEventListener('touchmove', cancelPinch);
        };
    }

    override identityNote(): TranslationKey | undefined {
        return this.info.installed ? undefined : 'notices.identityIos';
    }

    override inAppBrowserNote(): TranslationKey | undefined {
        return this.info.inAppBrowser ? 'notices.inApp.ios' : undefined;
    }
}
