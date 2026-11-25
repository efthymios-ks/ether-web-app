import type { TranslationKey } from '../app/localization/translationTypes.js';
import type { DevicePlatform } from '../core/deviceInfo.js';
import { BasePlatform, COMMON_FAILURE_HINTS } from './basePlatform.js';
import type { Hint, InstallMethod } from './platform.js';

// Android: Chrome can prompt for local network access.
export class AndroidPlatform extends BasePlatform {
    readonly kind = 'android';

    override devicePlatform(): DevicePlatform {
        return 'Android';
    }

    override pairingFailureHints(): readonly Hint[] {
        return [
            ...COMMON_FAILURE_HINTS,
            {
                id: 'local-network',
                title: 'pairing.hints.localNetworkTitle',
                text: 'pairing.hints.localNetworkAndroidText',
            },
        ];
    }

    override installMethod(): InstallMethod {
        return this.info.installed ? 'none' : 'prompt';
    }

    override installSteps(): readonly TranslationKey[] {
        return ['notices.install.android'];
    }

    override inAppBrowserNote(): TranslationKey | undefined {
        return this.info.inAppBrowser ? 'notices.inApp.android' : undefined;
    }
}
