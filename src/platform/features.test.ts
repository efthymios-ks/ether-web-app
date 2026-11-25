import { describe, expect, it } from 'vitest';
import type { Capabilities, DeviceInfo } from '../core/deviceInfo.js';
import { supportsDirectoryPicker, supportsFileHandling } from './features.js';

const CAPABILITIES: Capabilities = {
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
    launchQueue: true,
};

const IPHONE_SAFARI: Partial<DeviceInfo> = {
    os: 'iOS',
    deviceType: 'phone',
    model: 'iPhone',
    browser: 'Safari',
    engine: 'WebKit',
};

const ANDROID_CHROME: Partial<DeviceInfo> = {
    os: 'Android',
    deviceType: 'phone',
    model: 'Pixel 8',
    browser: 'Chrome',
    engine: 'Blink',
};

function deviceInfo(overrides: Partial<DeviceInfo>, capabilities: Partial<Capabilities> = {}): DeviceInfo {
    return {
        os: 'Windows',
        deviceType: 'desktop',
        browser: 'Chrome',
        browserVersion: '133.0.6943.49',
        engine: 'Blink',
        engineVersion: '133.0.6943.49',
        displayMode: 'browser',
        installed: false,
        inAppBrowser: false,
        touch: false,
        capabilities: { ...CAPABILITIES, ...capabilities },
        label: 'Test',
        ...overrides,
    };
}

describe('supportsDirectoryPicker', () => {
    it.each<[string, Partial<DeviceInfo>]>([
        ['Chrome on Windows', { os: 'Windows' }],
        ['Safari on a Mac', { os: 'macOS', browser: 'Safari', browserVersion: '18.4', engine: 'WebKit' }],
        ['Firefox on Linux', { os: 'Linux', browser: 'Firefox', browserVersion: '133.0', engine: 'Gecko' }],
        ['Chrome on a Chromebook', { os: 'ChromeOS' }],
    ])('offers the Folder button on desktop, %s', (_, overrides) => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo(overrides));

        // Assert
        expect(isSupported).toBe(true);
    });

    it('hides the Folder button on desktop where the browser has no webkitdirectory', () => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo({ os: 'Windows' }, { folderInput: false }));

        // Assert
        expect(isSupported).toBe(false);
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['Chrome 130', { ...ANDROID_CHROME, browserVersion: '130.0.6723.102', engineVersion: '130.0.6723.102' }],
        ['Chrome 132', { ...ANDROID_CHROME, browserVersion: '132.0.6834.79', engineVersion: '132.0.6834.79' }],
        ['a Chromium version it couldn’t read', { ...ANDROID_CHROME, engineVersion: undefined }],
        ['Samsung Internet 27 on Chromium 125', {
            ...ANDROID_CHROME,
            browser: 'Samsung Internet',
            browserVersion: '27.0',
            engineVersion: '125.0.0.0',
        }],
        ['Firefox, which opens the usual file picker', {
            ...ANDROID_CHROME,
            browser: 'Firefox',
            engine: 'Gecko',
            engineVersion: undefined,
        }],
        ['a tablet', { ...ANDROID_CHROME, deviceType: 'tablet' }],
    ])('offers the Folder button on Android, %s', (_, overrides) => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo(overrides));

        // Assert
        expect(isSupported).toBe(true);
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['Chrome, with the version from Client Hints', { engineVersion: '131.0.6778.135' }],
        ['Chrome, with the version from the reduced user agent', { engineVersion: '131.0.0.0' }],
        ['Edge', { browser: 'Edge', browserVersion: '131.0.2903.48', engineVersion: '131.0.6778.135' }],
        ['Samsung Internet', { browser: 'Samsung Internet', browserVersion: '28.0', engineVersion: '131.0.0.0' }],
    ])('hides the Folder button on Android in Chromium 131, which crashes: %s', (_, overrides) => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo({ ...ANDROID_CHROME, ...overrides }));

        // Assert
        expect(isSupported).toBe(false);
    });

    it('keeps the Folder button in Chromium 131 on desktop', () => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo({ engineVersion: '131.0.6778.86' }));

        // Assert
        expect(isSupported).toBe(true);
    });

    it('hides the Folder button on Android where the browser has no webkitdirectory', () => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo(ANDROID_CHROME, { folderInput: false }));

        // Assert
        expect(isSupported).toBe(false);
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['Safari on an iPhone on iOS 18.4', { ...IPHONE_SAFARI, osVersion: '18.4' }],
        ['Safari 26 on an iPhone, its user agent frozen at 18.6', { ...IPHONE_SAFARI, osVersion: '18.6' }],
        ['Chrome on an iPhone on iOS 26', { ...IPHONE_SAFARI, browser: 'Chrome', osVersion: '26.1' }],
        ['Safari on an iPad, by its Safari version', {
            ...IPHONE_SAFARI, os: 'iPadOS', deviceType: 'tablet', model: 'iPad', osVersion: '18.5',
        }],
    ])('offers the Folder button on iOS 18.4 and later, %s', (_, overrides) => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo(overrides));

        // Assert
        expect(isSupported).toBe(true);
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['iOS 18.3', { ...IPHONE_SAFARI, osVersion: '18.3' }],
        ['iOS 17.4', { ...IPHONE_SAFARI, osVersion: '17.4' }],
        ['an unknown iOS version', IPHONE_SAFARI],
    ])('hides the Folder button on %s, whose picker offers files only', (_, overrides) => {
        // Act
        const isSupported = supportsDirectoryPicker(deviceInfo(overrides));

        // Assert
        expect(isSupported).toBe(false);
    });

    it('hides the Folder button on iOS 18.4 where the browser has no webkitdirectory', () => {
        // Arrange
        const info = deviceInfo({ ...IPHONE_SAFARI, osVersion: '18.4' }, { folderInput: false });

        // Act
        const isSupported = supportsDirectoryPicker(info);

        // Assert
        expect(isSupported).toBe(false);
    });
});

describe('supportsFileHandling', () => {
    it.each<[string, Partial<DeviceInfo>]>([
        ['Chrome on Windows', { os: 'Windows' }],
        ['Edge on Windows', { os: 'Windows', browser: 'Edge' }],
        ['Chrome on a Mac', { os: 'macOS', model: 'Mac' }],
        ['Chrome on a Chromebook', { os: 'ChromeOS' }],
    ])('opens files with the installed app on desktop, %s', (_, overrides) => {
        // Arrange
        const info = deviceInfo({ ...overrides, displayMode: 'standalone', installed: true });

        // Act
        const isSupported = supportsFileHandling(info);

        // Assert
        expect(isSupported).toBe(true);
    });

    it('opens no files in a browser tab, which the file manager never starts', () => {
        // Act
        const isSupported = supportsFileHandling(deviceInfo({ os: 'Windows' }));

        // Assert
        expect(isSupported).toBe(false);
    });

    it('opens no files in an installed app whose browser has no launch queue', () => {
        // Arrange
        const info = deviceInfo({ os: 'macOS', browser: 'Safari', installed: true }, { launchQueue: false });

        // Act
        const isSupported = supportsFileHandling(info);

        // Assert
        expect(isSupported).toBe(false);
    });

    it.each<[string, Partial<DeviceInfo>]>([
        ['Android', ANDROID_CHROME],
        ['an iPhone', IPHONE_SAFARI],
    ])('opens no files on %s', (_, overrides) => {
        // Arrange
        const info = deviceInfo({ ...overrides, displayMode: 'standalone', installed: true });

        // Act
        const isSupported = supportsFileHandling(info);

        // Assert
        expect(isSupported).toBe(false);
    });
});
