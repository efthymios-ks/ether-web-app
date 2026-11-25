import { afterEach, describe, expect, it } from 'vitest';
import {
    formatClock,
    formatDay,
    formatMonth,
    formatPercent,
    formatRelative,
    formatShortWhen,
    formatSize,
    formatTakenAt,
    formatTime,
    formatTimeLeft,
    relativeWhen,
} from './format.js';
import { setLanguage, t } from './localization/translations.js';

describe('formatSize', () => {
    it('uses decimal units the way phones show sizes', () => {
        // Act & Assert
        expect(formatSize(512)).toBe('512 B');
        expect(formatSize(3_800_000_000)).toBe('3.8 GB');
        expect(formatSize(21_000_000_000)).toBe('21.0 GB');
        expect(formatSize(250_000_000)).toBe('250 MB');
    });
});

describe('formatTimeLeft', () => {
    it('reads as seconds, minutes, or hours and minutes', () => {
        // Act & Assert
        expect(formatTimeLeft(undefined)).toBe('');
        expect(formatTimeLeft(24.2)).toBe('25 s left');
        expect(formatTimeLeft(150)).toBe('3 min left');
        expect(formatTimeLeft(3900)).toBe('1 h 5 min left');
        expect(formatTimeLeft(2 * 86_400 + 3 * 3600)).toBe('2 d 3 h left');
    });
});

describe('formatClock and formatPercent', () => {
    it('formats video lengths and progress', () => {
        // Act & Assert
        expect(formatClock(42)).toBe('0:42');
        expect(formatClock(3729)).toBe('1:02:09');
        expect(formatPercent(64.06)).toBe('64%');
        expect(formatPercent(0.5)).toBe('0.5%');
        expect(formatPercent(140)).toBe('100%');
    });
});

describe('formatDay', () => {
    it('names today and yesterday, and items without a date', () => {
        // Arrange
        const now = new Date(2026, 10, 23, 15, 0).getTime();

        // Act & Assert
        expect(formatDay('2026-11-23', now)).toBe('Today');
        expect(formatDay('2026-11-22', now)).toBe('Yesterday');
        expect(formatDay('no-date', now)).toBe('No date');
    });
});

describe('formatTakenAt', () => {
    it('keeps the time zone the photo was taken in (MD-07)', () => {
        // Act
        const text = formatTakenAt('2026-11-23T14:05:42+01:00');

        // Assert
        expect(text).toContain('UTC+01:00');
    });
});

describe('formatShortWhen', () => {
    it('keeps a thin row’s date short: the time today, then Yesterday, then the date', () => {
        // Arrange
        const now = new Date(2026, 10, 24, 15, 0).getTime();
        const today = new Date(2026, 10, 24, 9, 19).getTime();

        // Act & Assert
        expect(formatShortWhen(today, now)).toBe(formatTime(today));
        expect(formatShortWhen(new Date(2026, 10, 23, 22, 0).getTime(), now)).toBe('Yesterday');
        expect(formatShortWhen(new Date(2026, 2, 3).getTime(), now)).not.toMatch(/2026/);
        expect(formatShortWhen(new Date(2025, 2, 3).getTime(), now)).toMatch(/2025/);
    });
});

describe('relativeWhen', () => {
    it('reads as formatRelative does, from inside a translated text', () => {
        // Arrange
        const now = new Date(2026, 10, 24, 15, 0).getTime();
        const times = [
            new Date(2026, 10, 24, 9, 19).getTime(),
            new Date(2026, 10, 23, 22, 0).getTime(),
            new Date(2026, 2, 3, 8, 0).getTime(),
        ];

        // Act
        const texts = times.map(time => t({
            key: 'sessions.lastConnected',
            params: { when: relativeWhen(time, now) },
        }));

        // Assert
        expect(texts).toEqual(times.map(time => `Last connected: ${formatRelative(time, now)}`));
    });
});

describe('in Greek', () => {
    afterEach(() => {
        setLanguage('en');
        localStorage.clear();
    });

    it('formats sizes, days and months for Greek readers, with the units unchanged', () => {
        // Arrange
        const now = new Date(2026, 10, 25, 15, 0).getTime();
        setLanguage('el');

        // Act
        const texts = [
            formatSize(3_800_000_000),
            formatPercent(0.5),
            formatDay('2026-11-23', now),
            formatDay('2026-11-24', now),
            formatMonth('2026-11'),
            formatMonth('no-date'),
        ];

        // Assert
        expect(texts).toEqual([
            '3,8 GB',
            '0,5%',
            'Δευ 23 Νοε 2026',
            'Χθες',
            'Νοέμβριος 2026',
            'Χωρίς ημερομηνία',
        ]);
    });

    it('says how long is left with the plural the number needs', () => {
        // Arrange
        setLanguage('el');

        // Act
        const texts = [formatTimeLeft(0.4), formatTimeLeft(24.2), formatTimeLeft(150), formatTimeLeft(3900)];

        // Assert
        expect(texts).toEqual(['απομένει 1 δευτ.', 'απομένουν 25 δευτ.', 'απομένουν 3 λεπ.', 'απομένουν 1 ώρ. 5 λεπ.']);
    });
});

describe('formatMonth', () => {
    it('names a month with its year, and says No date for anything else', () => {
        // Act & Assert
        expect(formatMonth('2026-11')).toBe('November 2026');
        expect(formatMonth('no-date')).toBe('No date');
    });
});
