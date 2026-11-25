import { describe, expect, it } from 'vitest';
import {
    effectiveVisibility,
    EVERYONE_WINDOW_MS,
    everyoneWindowEnd,
    isVisibility,
    startEveryoneWindow,
} from './visibility.js';
import type { VisibilitySettings } from './visibility.js';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const MINUTE = 60_000;

function settings(visibleTo: VisibilitySettings['visibleTo'], visibleToEveryoneUntil = 0): VisibilitySettings {
    return { visibleTo, visibleToEveryoneUntil };
}

describe('isVisibility', () => {
    it.each(['everyone', 'paired', 'none'])('knows %s', value => {
        // Act & Assert
        expect(isVisibility(value)).toBe(true);
    });

    it.each(['friends', '', null, undefined, 1])('refuses %s', value => {
        // Act & Assert
        expect(isVisibility(value)).toBe(false);
    });
});

describe('everyoneWindowEnd', () => {
    it('lasts ten minutes from its start', () => {
        // Act
        const until = startEveryoneWindow(NOW);

        // Assert
        expect(until - NOW).toBe(10 * MINUTE);
        expect(EVERYONE_WINDOW_MS).toBe(10 * MINUTE);
        expect(everyoneWindowEnd(settings('paired', until), NOW)).toBe(until);
        expect(everyoneWindowEnd(settings('none', until), NOW + 9 * MINUTE)).toBe(until);
    });

    it('is over at its end, and never runs without one', () => {
        // Arrange
        const until = startEveryoneWindow(NOW);

        // Act & Assert
        expect(everyoneWindowEnd(settings('paired', until), until)).toBeUndefined();
        expect(everyoneWindowEnd(settings('paired', until), until + 1)).toBeUndefined();
        expect(everyoneWindowEnd(settings('paired'), NOW)).toBeUndefined();
    });

    it('does not count while the device is visible to everyone anyway', () => {
        // Act & Assert
        expect(everyoneWindowEnd(settings('everyone', startEveryoneWindow(NOW)), NOW)).toBeUndefined();
    });

    it('does not count when its end lies further ahead than a window lasts', () => {
        // Arrange
        const until = startEveryoneWindow(NOW);

        // Act
        const afterClockSetBack = everyoneWindowEnd(settings('none', until), NOW - MINUTE);
        const nonsense = everyoneWindowEnd(settings('none', Number.MAX_SAFE_INTEGER), NOW);

        // Assert
        expect(afterClockSetBack).toBeUndefined();
        expect(nonsense).toBeUndefined();
    });
});

describe('effectiveVisibility', () => {
    it('is the setting while no window runs', () => {
        // Act & Assert
        expect(effectiveVisibility(settings('everyone'), NOW)).toBe('everyone');
        expect(effectiveVisibility(settings('paired'), NOW)).toBe('paired');
        expect(effectiveVisibility(settings('none'), NOW)).toBe('none');
    });

    it('is everyone while the window runs, and the setting again once it ends', () => {
        // Arrange
        const windowed = settings('paired', startEveryoneWindow(NOW));

        // Act & Assert
        expect(effectiveVisibility(windowed, NOW + MINUTE)).toBe('everyone');
        expect(effectiveVisibility(windowed, NOW + 10 * MINUTE)).toBe('paired');
    });
});
