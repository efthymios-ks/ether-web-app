import type { DeviceInfo, OS } from '../core/deviceInfo.js';
import type { PlatformKind } from './platform.js';

// Features whose support depends on the device family or on a browser or OS version, not on a capability flag alone.
// Platform and app code ask these functions, and never read the capability flags behind them.

// Chromium 131 on Android crashes when a folder is picked with `<input webkitdirectory>`: Chrome, and the
// browsers built on it, such as Edge, Samsung Internet and Opera, which carry the same Blink version.
const CHROMIUM_ANDROID_FOLDER_CRASH_VERSION = 131;

// iOS 18.4 is the first to pick a folder with `<input webkitdirectory>`; before it the picker offered files only.
const IOS_FOLDER_VERSION = [18, 4] as const;

type FeatureCheck = (info: DeviceInfo) => boolean;

// The same families createPlatform picks: iPhone and iPad, Android, and desktop for the rest.
const FAMILIES: Readonly<Partial<Record<OS, PlatformKind>>> = Object.freeze({
    iOS: 'ios',
    iPadOS: 'ios',
    Android: 'android',
});

function familyOf(info: DeviceInfo): PlatformKind {
    return FAMILIES[info.os] ?? 'desktop';
}

// "131.0.6778.135" from Client Hints, "131.0.0.0" from the reduced user agent.
function majorVersion(version: string | undefined): number | undefined {
    const major = Number.parseInt(version ?? '', 10);

    return Number.isFinite(major) ? major : undefined;
}

// "18.4", "18.6.2" or "26.1" against [18, 4]; an unknown version is never at least anything.
function isVersionAtLeast(version: string | undefined, [major, minor]: readonly [number, number]): boolean {
    const [versionMajor, versionMinor] = (version ?? '').split('.').map(part => Number.parseInt(part, 10));
    if (versionMajor === undefined || !Number.isFinite(versionMajor)) {
        return false;
    }

    return versionMajor > major || (versionMajor === major && (versionMinor ?? 0) >= minor);
}

function desktopDirectoryPicker(info: DeviceInfo): boolean {
    return info.capabilities.folderInput;
}

// A browser that ignores `webkitdirectory` opens its usual file picker, and the files come without folders.
function androidDirectoryPicker(info: DeviceInfo): boolean {
    const isCrashingChromium = info.engine === 'Blink'
        && majorVersion(info.engineVersion) === CHROMIUM_ANDROID_FOLDER_CRASH_VERSION;

    return info.capabilities.folderInput && !isCrashingChromium;
}

// Every browser there is WebKit, so the iOS version decides. Safari 26 freezes the version in its user agent at
// 18.6, which is still past 18.4; an iPad that sends a Mac user agent gives its Safari version instead.
function iosDirectoryPicker(info: DeviceInfo): boolean {
    return info.capabilities.folderInput && isVersionAtLeast(info.osVersion, IOS_FOLDER_VERSION);
}

// The file manager starts only the installed app, in a window of its own.
function desktopFileHandling(info: DeviceInfo): boolean {
    return info.installed && info.capabilities.launchQueue;
}

// Chrome on Android opens no files with a web app.
function androidFileHandling(): boolean {
    return false;
}

// Safari has no `file_handlers`, in a tab or on the Home Screen.
function iosFileHandling(): boolean {
    return false;
}

const DIRECTORY_PICKER: Readonly<Record<PlatformKind, FeatureCheck>> = Object.freeze({
    desktop: desktopDirectoryPicker,
    android: androidDirectoryPicker,
    ios: iosDirectoryPicker,
});

const FILE_HANDLING: Readonly<Record<PlatformKind, FeatureCheck>> = Object.freeze({
    desktop: desktopFileHandling,
    android: androidFileHandling,
    ios: iosFileHandling,
});

// PK-03: the Folder button, `<input webkitdirectory>`, whose files keep their folder paths.
export function supportsDirectoryPicker(info: DeviceInfo): boolean {
    return DIRECTORY_PICKER[familyOf(info)](info);
}

// PK-10: "Open with Ether" from the file manager, through the manifest's `file_handlers` and the launch queue.
export function supportsFileHandling(info: DeviceInfo): boolean {
    return FILE_HANDLING[familyOf(info)](info);
}
