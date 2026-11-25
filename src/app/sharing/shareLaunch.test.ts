import { afterEach, describe, expect, it } from 'vitest';
import { takeOpenLaunch, takeShareOutcome } from './shareLaunch.js';

describe('takeShareOutcome', () => {
    afterEach(() => {
        history.replaceState(null, '', '/');
    });

    it('reads how the share ended once and takes it out of the address (PK-07)', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?share=received');

        // Act
        const outcome = takeShareOutcome();
        const again = takeShareOutcome();

        // Assert
        expect(outcome).toBe('received');
        expect(again).toBeUndefined();
        expect(`${location.pathname}${location.search}`).toBe('/ether-web-app/');
    });

    it('keeps the rest of the query and the code after #', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?debug=1&share=failed#ABCD-EFGH');

        // Act
        const outcome = takeShareOutcome();

        // Assert
        expect(outcome).toBe('failed');
        expect(location.search).toBe('?debug=1');
        expect(location.hash).toBe('#ABCD-EFGH');
    });

    it('takes an unknown value out of the address and reports nothing', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?share=https://other.test/');

        // Act
        const outcome = takeShareOutcome();

        // Assert
        expect(outcome).toBeUndefined();
        expect(location.search).toBe('');
    });

    it('leaves an address without it alone', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?debug=1#ABCD');

        // Act
        const outcome = takeShareOutcome();

        // Assert
        expect(outcome).toBeUndefined();
        expect(`${location.search}${location.hash}`).toBe('?debug=1#ABCD');
    });
});

describe('takeOpenLaunch', () => {
    afterEach(() => {
        history.replaceState(null, '', '/');
    });

    it('reads once that the app was opened with files, and takes it out of the address (PK-10)', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?open=files');

        // Act
        const isOpened = takeOpenLaunch();
        const again = takeOpenLaunch();

        // Assert
        expect([isOpened, again]).toEqual([true, false]);
        expect(`${location.pathname}${location.search}`).toBe('/ether-web-app/');
    });

    it('keeps the rest of the query and the code after #', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?debug=1&open=files#ABCD-EFGH');

        // Act
        const isOpened = takeOpenLaunch();

        // Assert
        expect(isOpened).toBe(true);
        expect(location.search).toBe('?debug=1');
        expect(location.hash).toBe('#ABCD-EFGH');
    });

    it('takes an unknown value out of the address and reports nothing', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?open=https://other.test/');

        // Act
        const isOpened = takeOpenLaunch();

        // Assert
        expect(isOpened).toBe(false);
        expect(location.search).toBe('');
    });

    it('leaves the share outcome to takeShareOutcome', () => {
        // Arrange
        history.replaceState(null, '', '/ether-web-app/?share=received');

        // Act
        const isOpened = takeOpenLaunch();

        // Assert
        expect(isOpened).toBe(false);
        expect(location.search).toBe('?share=received');
    });
});
