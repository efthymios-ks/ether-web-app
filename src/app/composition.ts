import { createClientAsync } from '../client/client.js';
import type { Client } from '../client/clientTypes.js';
import { getDeviceInfoAsync } from '../core/deviceInfo.js';
import type { DeviceInfo } from '../core/deviceInfo.js';
import { createDatabaseSink } from '../core/logDatabaseSink.js';
import { createLogger, installGlobalErrorHandlers } from '../core/logger.js';
import type { Logger, LoggerController } from '../core/logger.js';
import { createConsoleSink, createMemorySink, createPeerSink } from '../core/logSinks.js';
import type { MemorySink } from '../core/logSinks.js';
import { toLogRouting } from '../core/settings.js';
import type { Settings } from '../core/settings.js';
import { createShareInbox } from '../core/shareInbox.js';
import type { ShareInbox, ShareOutcome } from '../core/shareInbox.js';
import { createBrowserDiscovery } from '../discovery/browserDiscovery.js';
import { truncateMiddle } from '../media/fileNames.js';
import { canPreview, probePreviewSupportAsync } from '../media/mediaKind.js';
import { createBrowserMediaToolkit } from '../media/mediaToolkit.js';
import { createNetwork } from '../network/network.js';
import { createPlatform } from '../platform/createPlatform.js';
import { supportsFileHandling } from '../platform/features.js';
import type { Platform } from '../platform/platform.js';
import { openCameraAsync } from '../qr/camera.js';
import { jsQrDecoder } from '../qr/jsQrDecoder.js';
import { createQrMatrix, renderQrSvg } from '../qr/qrCode.js';
import { qrcodeGeneratorEncoder } from '../qr/qrcodeGeneratorEncoder.js';
import { createQrScanner } from '../qr/qrScanner.js';
import { openStorageAsync } from '../storage/deviceStorage.js';
import type { DeviceStorage } from '../storage/deviceStorage.js';
import { createApp } from './app.js';
import type { App } from './app.js';
import type { AppServices } from './appContext.js';
import { createDialogs } from './dialogs.js';
import { h } from './dom.js';
import { getLanguage, setMissingKeyHandler, startTranslations } from './localization/translations.js';
import { createLogViewer } from './logViewer/logViewer.js';
import type { LogViewer } from './logViewer/logViewer.js';
import { detectCameraAsync } from './pairing/cameraAvailability.js';
import { createCameraHub } from './pairing/cameraHub.js';
import type { CameraHub } from './pairing/cameraHub.js';
import { createPairingRelay, takeHashCode } from './pairing/pairingRelay.js';
import { createInstallController } from './pwa/installController.js';
import { announceSharedFilesAsync, registerServiceWorker } from './pwa/serviceWorkerClient.js';
import { createSettingsSheet } from './settings/settingsSheet.js';
import { storeOpenedFilesAsync } from './sharing/openedFiles.js';
import type { LaunchQueue } from './sharing/openedFiles.js';
import { takeOpenLaunch, takeShareOutcome } from './sharing/shareLaunch.js';
import {
    acquireConnectionLockAsync,
    checkSupport,
    renderNotSupported,
    renderOtherTab,
    renderStartupError,
} from './shell/startupGuards.js';
import { createThemeController } from './shell/themeController.js';
import type { ThemeController } from './shell/themeController.js';
import { createNotificationSound } from './sound/notificationSound.js';

// The composition root: the language and the theme → device info → platform → storage → logger → client →
// service worker and install → Settings sheet, and the log viewer with ?debug=1 → app. Only this file knows the
// concrete network, discovery, media and QR modules.

const QR_QUIET_ZONE = 4;

export interface StartOptions {
    readonly document?: Document;
}

export async function startAppAsync(options: StartOptions = {}): Promise<void> {
    const doc = options.document ?? document;
    // First, so the start-up screens and index.html's own words are already in the device's language.
    startTranslations({ document: doc });
    const theme = createThemeController({ root: doc.documentElement });
    const root = doc.querySelector<HTMLElement>('[data-role="app"]');
    if (root == null) {
        return;
    }

    // HS-06: read #<code> before anything else, and take it out of the address.
    const hashCode = takeHashCode();
    // PK-07: how the share that opened this page ended, taken out of the address as well.
    const shareOutcome = takeShareOutcome();
    // PK-10: whether the file manager opened this page with files, taken out of the address too.
    const isOpenedWithFiles = takeOpenLaunch();
    const support = checkSupport();
    if (!support.isSupported) {
        renderNotSupported(root, support);

        return;
    }

    // From here on, files opened with Ether are shared files, and the page says what it says after a share.
    const launchOutcome = isOpenedWithFiles ? await takeOpenedFilesAsync() : shareOutcome;
    const lock = await acquireConnectionLockAsync();
    if (lock.status === 'taken') {
        await showOtherTabAsync(root, hashCode, launchOutcome);

        return;
    }

    try {
        await composeAsync({ root, theme, hashCode, shareOutcome: launchOutcome });
    } catch (error) {
        renderStartupError(root, error, () => globalThis.location.reload());
    }
}

// PK-07: files shared into the app wait in a cache the service worker fills; a page that is not a secure
// context has no caches, and nothing can be shared into it either.
function createBrowserShareInbox(): ShareInbox {
    return createShareInbox({
        caches: typeof caches === 'undefined' ? undefined : caches,
        baseUrl: appUrl(),
    });
}

// PK-10: the files the file manager opened the installed app with wait in the share inbox, as a share's do.
// A window that holds the connection already hears of them from the service worker.
async function takeOpenedFilesAsync(): Promise<ShareOutcome | undefined> {
    const deviceInfo = await getDeviceInfoAsync();
    const launchQueue = (globalThis as typeof globalThis & { launchQueue?: LaunchQueue }).launchQueue;
    if (!supportsFileHandling(deviceInfo) || launchQueue == null) {
        return undefined;
    }

    return storeOpenedFilesAsync({
        launchQueue,
        inbox: createBrowserShareInbox(),
        notifyAsync: () => announceSharedFilesAsync(),
    });
}

// Test 18: the second tab doesn't pair. A code it was opened with goes to the tab that holds the connection (HS-07).
// PK-07, PK-10: a window opened by a share, or with files, says the files wait in the window that was open
// already; the service worker told that window, so this one has nothing to pass on.
async function showOtherTabAsync(
    root: HTMLElement,
    hashCode: string | undefined,
    shareOutcome: ShareOutcome | undefined,
): Promise<void> {
    const onRetry = (): void => globalThis.location.reload();
    renderOtherTab(root, { onRetry, ...(shareOutcome == null ? {} : { share: shareOutcome }) });
    if (hashCode == null) {
        return;
    }

    const relay = createPairingRelay();
    const isTaken = await relay.forwardAsync(hashCode);
    relay.dispose();
    renderOtherTab(root, { forwarded: isTaken, onRetry });
}

interface ComposeOptions {
    readonly root: HTMLElement;
    readonly theme: ThemeController;
    readonly hashCode: string | undefined;
    readonly shareOutcome: ShareOutcome | undefined;
}

interface Logging {
    readonly controller: LoggerController;
    readonly logger: Logger;
    readonly memorySink: MemorySink;
    readonly databaseSink: ReturnType<typeof createDatabaseSink>;
}

function createLogging(storage: DeviceStorage): Logging {
    const memorySink = createMemorySink();
    const databaseSink = createDatabaseSink({ store: storage.logs, runId: crypto.randomUUID() });
    const controller = createLogger({ sinks: [memorySink, createConsoleSink(), databaseSink, createPeerSink()] });

    return { controller, logger: controller.logger, memorySink, databaseSink };
}

// LG-05: settings route the logger live. With ?debug=1, debug logging is on for this page whatever is stored,
// so the log viewer shows everything and polls the candidate pairs (DL-06).
function routeLogging(logging: Logging, settings: Settings, isDebug: boolean): void {
    logging.controller.configure(toLogRouting(isDebug ? { ...settings, debugLogging: true } : settings));
    if (logging.memorySink.capacity !== settings.logBufferSize) {
        logging.memorySink.resize(settings.logBufferSize);
    }

    logging.databaseSink.setLimit(settings.logPreviousRunSize);
}

// HS-05, NW-06: reuse the scanner's camera when it is open; iOS allows one capture session at a time.
function createExposeLocalIps(camera: CameraHub, platform: Platform): () => Promise<(() => void) | null> {
    return async () => camera.retainOpen() ?? platform.exposeLocalIpsAsync();
}

function appUrl(): string {
    const url = new URL(globalThis.location.href);
    url.hash = '';
    url.search = '';

    return url.toString();
}

function buildVersion(doc: Document): string {
    return doc.querySelector<HTMLMetaElement>('meta[name="ether-build"]')?.content ?? 'dev';
}

function createDebugLogViewer(options: {
    readonly doc: Document;
    readonly client: Client;
    readonly logging: Logging;
    readonly deviceInfo: DeviceInfo;
    readonly version: string;
}): LogViewer {
    const container = h('div', { class: 'log-viewer-host' });
    options.doc.body.append(container);

    return createLogViewer({
        container,
        client: options.client,
        memorySink: options.logging.memorySink,
        databaseSink: options.logging.databaseSink,
        deviceInfo: options.deviceInfo,
        buildVersion: options.version,
        logger: options.logging.logger,
        isDebugLogging: () => true,
    });
}

// The QR codes are drawn with qrcode-generator and read, where the browser has no BarcodeDetector, with jsQR.
function createServices(logger: Logger): AppServices {
    return {
        renderQrSvg: text => {
            const matrix = createQrMatrix(text, qrcodeGeneratorEncoder);

            return renderQrSvg(matrix, { quietZone: QR_QUIET_ZONE });
        },
        createScanner: scannerOptions => createQrScanner({ ...scannerOptions, imageDecoder: jsQrDecoder }),
        openCameraAsync: constraints => openCameraAsync(constraints),
        canPreview,
        truncateMiddle,
        hasCameraAsync: () => detectCameraAsync(),
        discovery: createBrowserDiscovery({ logger }),
    };
}

async function createClientWithLoggingAsync(options: {
    readonly storage: DeviceStorage;
    readonly logging: Logging;
    readonly platform: Platform;
    readonly deviceInfo: DeviceInfo;
    readonly camera: CameraHub;
    readonly isDebug: boolean;
}): Promise<Client> {
    const { logging, platform } = options;
    const client = await createClientAsync({
        storage: options.storage.client,
        logger: logging.logger,
        loggerController: logging.controller,
        createNetwork,
        media: createBrowserMediaToolkit(logging.logger),
        appUrl: appUrl(),
        exposeLocalIps: createExposeLocalIps(options.camera, platform),
        defaultSettings: platform.settingDefaults(),
        platform: platform.devicePlatform(),
        isPhone: options.deviceInfo.deviceType === 'phone',
    });
    routeLogging(logging, client.settings, options.isDebug);
    client.on('settings', (settings: Settings) => routeLogging(logging, settings, options.isDebug));

    return client;
}

async function composeAsync(options: ComposeOptions): Promise<void> {
    const doc = options.root.ownerDocument;
    const deviceInfo = await getDeviceInfoAsync();
    const platform = createPlatform(deviceInfo);
    // No pinch or double-tap zoom for the page's whole life; the guard goes only when the page is unloaded.
    const releaseTouchZoom = platform.preventTouchZoom(doc);
    doc.defaultView?.addEventListener('pagehide', event => {
        if (!event.persisted) {
            releaseTouchZoom();
        }
    });
    const storage = await openStorageAsync();
    const logging = createLogging(storage);
    const { logger } = logging;
    installGlobalErrorHandlers(logger);
    setMissingKeyHandler((key, language) => logger.debug('app', 'translation missing', { key, language }));
    logger.info('device', 'detected', () => ({ ...deviceInfo, platform: platform.kind }));
    void probePreviewSupportAsync();

    const dialogs = createDialogs(doc.body);
    const services = createServices(logger);
    const camera = createCameraHub({ openCameraAsync: services.openCameraAsync, logger });
    // DL-01: the log viewer is a debug tool, there only with ?debug=1; the # part is reserved for pairing codes.
    const isDebug = new URLSearchParams(globalThis.location.search).get('debug') === '1';
    const client = await createClientWithLoggingAsync({ storage, logging, platform, deviceInfo, camera, isDebug });
    const serviceWorker = registerServiceWorker({ logger });
    const install = createInstallController({ platform, logger });

    const version = buildVersion(doc);
    const logViewer = isDebug ? createDebugLogViewer({ doc, client, logging, deviceInfo, version }) : undefined;
    const shareInbox = createBrowserShareInbox();
    const shell: { app?: App } = {};
    const settingsSheet = createSettingsSheet({
        client,
        dialogs,
        logger,
        buildVersion: version,
        // Clear all data also drops the shared files that were never sent.
        clearSavedLogsAsync: async () => {
            await logging.databaseSink.clearAsync();
            await shell.app?.clearSharedFilesAsync();
        },
        onAllDataCleared: () => shell.app?.navigate({ name: 'home' }),
    });

    // Halo plays only once the page has been touched, so the first tap or key press unlocks it, and any later one
    // resumes it after the system paused it (an iPhone app sent to the background). Safari on iPhone lets audio
    // start only from the end of a tap (touchend, click), never from pointerdown.
    const sound = createNotificationSound({ isEnabled: () => client.settings.sounds, logger });
    for (const type of ['touchend', 'click', 'keydown'] as const) {
        document.addEventListener(type, () => sound.unlock(), { capture: true, passive: true });
    }

    const app = createApp({
        root: options.root,
        client,
        platform,
        logger,
        services,
        dialogs,
        sound,
        camera,
        theme: options.theme,
        settingsSheet,
        ...(logViewer == null ? {} : { logViewer }),
        serviceWorker,
        install,
        shareInbox,
    });
    shell.app = app;
    await app.startAsync({
        hashCode: options.hashCode,
        ...(options.shareOutcome == null ? {} : { shareOutcome: options.shareOutcome }),
    });
    // DL-01: ?debug=1 opens the log viewer at start.
    logViewer?.open();

    logger.info('app', 'started', { version, screen: app.route.name, language: getLanguage() });
}
