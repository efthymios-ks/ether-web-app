import { describe, expect, it } from 'vitest';
import type { Capabilities, DeviceInfo } from '../core/deviceInfo.js';
import { createPlatform } from './createPlatform.js';

const ALL_CAPABILITIES: Capabilities = {
    webrtc: true,
    wakeLock: true,
    shareFiles: true,
    barcodeDetector: false,
    webLocks: true,
    persistentStorage: true,
    opfsWritable: false,
    camera: true,
    broadcastChannel: true,
    indexedDb: true,
    folderInput: true,
    launchQueue: false,
};

function deviceInfo(overrides: Partial<DeviceInfo>): DeviceInfo {
    return {
        os: 'Windows',
        deviceType: 'desktop',
        browser: 'Chrome',
        engine: 'Blink',
        displayMode: 'browser',
        installed: false,
        inAppBrowser: false,
        touch: false,
        capabilities: ALL_CAPABILITIES,
        label: 'Windows · Chrome',
        ...overrides,
    };
}

describe('createPlatform', () => {
    it('picks iOS for iPhone and iPad', () => {
        // Act & Assert
        expect(createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone', model: 'iPhone' })).kind).toBe('ios');
        expect(createPlatform(deviceInfo({ os: 'iPadOS', deviceType: 'tablet', model: 'iPad' })).kind).toBe('ios');
    });

    it('picks Android, and desktop for the rest', () => {
        // Assert
        expect(createPlatform(deviceInfo({ os: 'Android', deviceType: 'phone' })).kind).toBe('android');
        expect(createPlatform(deviceInfo({ os: 'macOS' })).kind).toBe('desktop');
        expect(createPlatform(deviceInfo({ os: 'Linux' })).kind).toBe('desktop');
    });

    it.each<[string, Partial<DeviceInfo>, string]>([
        ['an Android phone', { os: 'Android', deviceType: 'phone' }, 'Android'],
        ['an Android tablet', { os: 'Android', deviceType: 'tablet' }, 'Android'],
        ['an iPhone', { os: 'iOS', deviceType: 'phone', model: 'iPhone' }, 'iPhone'],
        ['an iPad', { os: 'iPadOS', deviceType: 'tablet', model: 'iPad' }, 'iPad'],
        ['Windows', { os: 'Windows' }, 'Windows'],
        ['a Mac', { os: 'macOS', model: 'Mac' }, 'Mac'],
        ['Linux', { os: 'Linux' }, 'Linux'],
        ['a Chromebook', { os: 'ChromeOS' }, 'ChromeOS'],
        ['an unknown computer', { os: 'Unknown' }, 'Computer'],
        ['an unknown tablet', { os: 'Unknown', deviceType: 'tablet' }, 'Tablet'],
    ])('names the platform of %s for other devices', (_, overrides, expected) => {
        // Act
        const platform = createPlatform(deviceInfo(overrides));

        // Assert
        expect(platform.devicePlatform()).toBe(expected);
    });

    it('defaults the device name to an adjective and a Greek hero or god', () => {
        // Act
        const name = createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone', model: 'iPhone' })).settingDefaults().deviceName;

        // Assert
        expect(name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
        expect(name).not.toContain('iPhone');
    });
});

describe('IosPlatform', () => {
    it('cancels Safari pinch gestures and two-finger moves until removed', () => {
        // Arrange
        const platform = createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone' }));
        const target = new EventTarget() as Document;
        const fire = (event: Event): boolean => {
            target.dispatchEvent(event);

            return event.defaultPrevented;
        };
        const twoFingers = (): Event => Object.assign(new Event('touchmove', { cancelable: true }), { touches: [{}, {}] });
        const oneFinger = (): Event => Object.assign(new Event('touchmove', { cancelable: true }), { touches: [{}] });

        // Act
        const remove = platform.preventTouchZoom(target);
        const pinch = fire(new Event('gesturestart', { cancelable: true }));
        const twoFingerMove = fire(twoFingers());
        const scroll = fire(oneFinger());
        remove();
        const afterRemove = fire(new Event('gesturestart', { cancelable: true }));

        // Assert
        expect([pinch, twoFingerMove, scroll, afterRemove]).toEqual([true, true, false, false]);
    });

    it('warns that iOS pauses the connection in the background', () => {
        // Act
        const platform = createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone', model: 'iPhone' }));

        // Assert
        expect(platform.suspendsInBackground).toBe(true);
        expect(platform.transferBackgroundWarning()).toBe('notices.keepOpenIos');
    });

    it('takes shared files on Android and desktop, never on iPhone or iPad, which have no share target (PK-07)', () => {
        // Act
        const iphone = createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone', model: 'iPhone' }));
        const ipad = createPlatform(deviceInfo({ os: 'iPadOS', deviceType: 'tablet', model: 'iPad', installed: true }));
        const android = createPlatform(deviceInfo({ os: 'Android', deviceType: 'phone' }));
        const desktop = createPlatform(deviceInfo({ os: 'ChromeOS' }));

        // Assert
        expect([iphone.takesSharedFiles, ipad.takesSharedFiles]).toEqual([false, false]);
        expect([android.takesSharedFiles, desktop.takesSharedFiles]).toEqual([true, true]);
    });

    it('offers installing through instructions in a Safari tab', () => {
        // Act
        const tab = createPlatform(deviceInfo({ os: 'iOS', deviceType: 'phone' }));

        // Assert
        expect(tab.installMethod()).toBe('instructions');
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['an iPhone', { os: 'iOS', deviceType: 'phone', model: 'iPhone', browser: 'Safari', engine: 'WebKit' }],
        ['an iPad', { os: 'iPadOS', deviceType: 'tablet', model: 'iPad', browser: 'Safari', engine: 'WebKit' }],
    ])('offers Photos & videos, Files and Folder on %s from iOS 18.4 (PK-03)', (_, overrides) => {
        // Act
        const kinds = createPlatform(deviceInfo({ ...overrides, osVersion: '18.4' })).pickerButtons()
            .map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['media', 'files', 'folder']);
    });

    it('hides the folder picker before iOS 18.4, even with webkitdirectory (PK-03)', () => {
        // Arrange
        const iphone = { os: 'iOS', deviceType: 'phone', model: 'iPhone', osVersion: '18.3' } as const;

        // Act
        const kinds = createPlatform(deviceInfo(iphone)).pickerButtons().map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['media', 'files']);
    });
});

describe('AndroidPlatform', () => {
    it('lists the local network permission among the failure hints', () => {
        // Act
        const platform = createPlatform(deviceInfo({ os: 'Android', deviceType: 'phone' }));

        // Assert
        expect(platform.pairingFailureHints().map(hint => hint.id)).toContain('local-network');
    });

    it('offers Photos & videos, Files and Folder (PK-03)', () => {
        // Arrange
        const android = deviceInfo({
            os: 'Android',
            deviceType: 'phone',
            browserVersion: '132.0.6834.79',
            engineVersion: '132.0.6834.79',
        });

        // Act
        const buttons = createPlatform(android).pickerButtons();

        // Assert
        expect(buttons.map(button => button.kind)).toEqual(['media', 'files', 'folder']);
        expect(buttons.at(-1)).toMatchObject({ directory: true, multiple: true, accept: '' });
    });

    it('hides the folder picker in Chromium 131, which crashes when a folder is picked', () => {
        // Arrange
        const android = deviceInfo({ os: 'Android', deviceType: 'phone', engineVersion: '131.0.6778.135' });

        // Act
        const kinds = createPlatform(android).pickerButtons().map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['media', 'files']);
    });

    it('hides the folder picker where the browser has no webkitdirectory', () => {
        // Arrange
        const capabilities = { ...ALL_CAPABILITIES, folderInput: false };
        const android = deviceInfo({
            os: 'Android',
            deviceType: 'phone',
            engineVersion: '132.0.6834.79',
            capabilities,
        });

        // Act
        const kinds = createPlatform(android).pickerButtons().map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['media', 'files']);
    });
});

describe('DesktopPlatform', () => {
    it('offers Files and Folder only', () => {
        // Arrange
        const windows = createPlatform(deviceInfo({}));

        // Act & Assert
        expect(windows.pickerButtons().map(button => button.kind)).toEqual(['files', 'folder']);
    });

    it('keeps Folder in Chromium 131, whose crash is on Android only', () => {
        // Arrange
        const windows = createPlatform(deviceInfo({ engineVersion: '131.0.6778.86' }));

        // Act
        const kinds = windows.pickerButtons().map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['files', 'folder']);
    });

    it('offers Files only where the browser has no webkitdirectory', () => {
        // Arrange
        const capabilities = { ...ALL_CAPABILITIES, folderInput: false };

        // Act
        const kinds = createPlatform(deviceInfo({ capabilities })).pickerButtons().map(button => button.kind);

        // Assert
        expect(kinds).toEqual(['files']);
    });
});
