import { describe, expect, it, vi } from 'vitest';
import { isStorageSupported } from '../../storage/storageSupport.js';
import {
    acquireConnectionLockAsync,
    checkSupport,
    CONNECTION_LOCK,
    renderNotSupported,
    renderOtherTab,
    SHARE_FAILED_TEXT,
    SHARE_FAILED_TITLE,
    SHARED_ELSEWHERE_TEXT,
    SHARED_ELSEWHERE_TITLE,
} from './startupGuards.js';
import { t } from '../localization/translations.js';

// The storage folder decides what storage support means (storageSupport.test.ts); here it only answers.
vi.mock(import('../../storage/storageSupport.js'), () => ({
    isStorageSupported: vi.fn(() => true),
}));

function createLocks(isHeldElsewhere: boolean) {
    const names: string[] = [];

    return {
        names,
        request: async (name: string, _options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void>) => {
            names.push(name);
            void callback(isHeldElsewhere ? null : { name });
        },
    };
}

describe('checkSupport', () => {
    it('lists what is missing when WebRTC or IndexedDB is absent (§2)', () => {
        // Arrange
        const scope = { RTCPeerConnection: undefined } as unknown as typeof globalThis;
        vi.mocked(isStorageSupported).mockReturnValueOnce(false);

        // Act
        const check = checkSupport(scope);

        // Assert
        expect(check.isSupported).toBe(false);
        expect(check.missing).toEqual(['shell.startup.featureWebRtc', 'shell.startup.featureStorage']);
        expect(isStorageSupported).toHaveBeenLastCalledWith(scope);
    });

    it('passes when both exist', () => {
        // Arrange
        const scope = { RTCPeerConnection: function RTCPeerConnection() {} } as unknown as typeof globalThis;

        // Act & Assert
        expect(checkSupport(scope).isSupported).toBe(true);
    });

    it('draws one clear not-supported screen', () => {
        // Arrange
        const container = document.createElement('div');

        // Act
        renderNotSupported(container, { isSupported: false, missing: ['shell.startup.featureStorage'] });

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe('This browser can’t run Ether');
        expect(container.textContent).toContain('IndexedDB storage');
    });
});

describe('acquireConnectionLockAsync', () => {
    it('takes the ether-connection lock when it is free (§7.5)', async () => {
        // Arrange
        const locks = createLocks(false);

        // Act
        const lock = await acquireConnectionLockAsync(locks);

        // Assert
        expect(lock.status).toBe('acquired');
        expect(locks.names).toEqual([CONNECTION_LOCK]);
    });

    it('reports another tab holding it (test 18)', async () => {
        // Act
        const lock = await acquireConnectionLockAsync(createLocks(true));

        // Assert
        expect(lock.status).toBe('taken');
    });

    it('carries on without Web Locks', async () => {
        // Act
        const lock = await acquireConnectionLockAsync({} as never);

        // Assert
        expect(lock.status).toBe('unsupported');
    });
});

describe('renderOtherTab', () => {
    it('says Ether is open in another tab, and whether a code was passed on (HS-07)', () => {
        // Arrange
        const container = document.createElement('div');
        let retries = 0;

        // Act
        renderOtherTab(container, { forwarded: false, onRetry: () => retries++ });
        container.querySelector('button')?.click();

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe('Ether is open in another tab');
        expect(container.textContent).toContain('Scan the reply from inside the app');
        expect(retries).toBe(1);
    });

    it('says only that pairing continued in the other tab when it took the reply (HS-07)', () => {
        // Arrange
        const container = document.createElement('div');

        // Act
        renderOtherTab(container, { forwarded: true, onRetry: () => undefined });

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe('Pairing continued in the other tab');
        expect(container.textContent).toContain('you can close this one');
        expect(container.querySelector('button')).toBeNull();
    });

    it('says the shared files wait in the window that was open already, with Try again (PK-07)', () => {
        // Arrange
        const container = document.createElement('div');
        let retries = 0;

        // Act
        renderOtherTab(container, { share: 'received', onRetry: () => retries++ });
        container.querySelector('button')?.click();

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe(t(SHARED_ELSEWHERE_TITLE));
        expect(container.querySelector('p')?.textContent).toBe(t(SHARED_ELSEWHERE_TEXT));
        expect(container.querySelector('button')?.textContent).toBe('Try again');
        expect(retries).toBe(1);
    });

    it('says a share that couldn’t be stored didn’t arrive (PK-07)', () => {
        // Arrange
        const container = document.createElement('div');

        // Act
        renderOtherTab(container, { share: 'failed', onRetry: () => undefined });

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe(t(SHARE_FAILED_TITLE));
        expect(container.querySelector('p')?.textContent).toBe(t(SHARE_FAILED_TEXT));
    });

    it('stays the plain other-tab screen after a share that held no files', () => {
        // Arrange
        const container = document.createElement('div');

        // Act
        renderOtherTab(container, { share: 'empty', onRetry: () => undefined });

        // Assert
        expect(container.querySelector('h1')?.textContent).toBe('Ether is open in another tab');
    });
});
