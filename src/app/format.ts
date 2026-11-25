import type { TranslationValue } from './localization/translationTypes.js';
import { getFormatLocale, t } from './localization/translations.js';
import {
    formatDateTimeIn,
    formatDateWithIn,
    formatNumberIn,
    formatSizeIn,
    formatTimeIn,
} from './localization/valueFormats.js';

// Text the screens show for sizes, durations and dates, in the current language: "3.8 GB" and
// "Mon, Nov 23, 2026" in English, "3,8 GB" and "Δευ 23 Νοε 2026" in Greek. Sizes use decimal units, as phones do.
// What these return is drawn once; inside a translated text, pass the raw value instead ({ size: bytes },
// { time: epochMs }, see localization/translationTypes.ts), so a language switch formats it again.

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAY_MS = 24 * 60 * 60 * 1000;

export function formatSize(bytes: number): string {
    return formatSizeIn(getFormatLocale(), bytes);
}

export function formatTimeLeft(seconds: number | undefined): string {
    if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
        return '';
    }

    if (seconds < MINUTE) {
        return t('common.time.secondsLeft', { count: Math.max(1, Math.ceil(seconds)) });
    }

    if (seconds < HOUR) {
        return t('common.time.minutesLeft', { count: Math.ceil(seconds / MINUTE) });
    }

    if (seconds < DAY) {
        const hours = Math.floor(seconds / HOUR);
        const minutes = Math.ceil((seconds - hours * HOUR) / MINUTE);

        return t('common.time.hoursMinutesLeft', { hours, minutes });
    }

    const days = Math.floor(seconds / DAY);
    const hours = Math.ceil((seconds - days * DAY) / HOUR);

    return t('common.time.daysHoursLeft', { days, hours });
}

export interface LiveRate {
    readonly bytesPerSecond: number;
    readonly secondsLeft?: number;
    readonly stalled?: boolean;
}

// Video length and countdowns: "0:42", "12:05", "1:02:09", the same in every language.
export function formatClock(totalSeconds: number): string {
    const seconds = Math.max(0, Math.round(totalSeconds));
    const hours = Math.floor(seconds / HOUR);
    const minutes = Math.floor((seconds % HOUR) / MINUTE);
    const rest = `${seconds % MINUTE}`.padStart(2, '0');

    return hours > 0 ? `${hours}:${`${minutes}`.padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function formatPercent(percent: number): string {
    const clamped = Math.min(100, Math.max(0, percent));
    const locale = getFormatLocale();
    const number = clamped > 0 && clamped < 1
        ? formatNumberIn(locale, clamped, 1)
        : formatNumberIn(locale, Math.floor(clamped));

    return `${number}%`;
}

export function formatDateTime(epochMs: number): string {
    return formatDateTimeIn(getFormatLocale(), epochMs);
}

export function formatTime(epochMs: number): string {
    return formatTimeIn(getFormatLocale(), epochMs);
}

// "Today 14:02", "Yesterday 09:10", or the date.
export function formatRelative(epochMs: number, now: number = Date.now()): string {
    const days = startOfDay(now) - startOfDay(epochMs);
    if (days === 0) {
        return t('common.time.todayAt', { time: formatTime(epochMs) });
    }

    if (days === DAY_MS) {
        return t('common.time.yesterdayAt', { time: formatTime(epochMs) });
    }

    return formatDateWithIn(getFormatLocale(), epochMs, { dateStyle: 'medium' });
}

// formatRelative as a value inside a translated text, so a language switch formats it again:
// { key: 'sessions.lastConnected', params: { when: relativeWhen(epochMs) } }.
export function relativeWhen(epochMs: number, now: number = Date.now()): TranslationValue {
    const days = startOfDay(now) - startOfDay(epochMs);
    if (days === 0) {
        return { key: 'common.time.todayAt', params: { time: { time: epochMs } } };
    }

    if (days === DAY_MS) {
        return { key: 'common.time.yesterdayAt', params: { time: { time: epochMs } } };
    }

    return { date: epochMs };
}

// Short enough for a thin row's meta line (§13): the time today, "Yesterday", "23 Nov", or "23 Nov 2025".
export function formatShortWhen(epochMs: number, now: number = Date.now()): string {
    const days = Math.round((startOfDay(now) - startOfDay(epochMs)) / DAY_MS);
    if (days === 0) {
        return formatTime(epochMs);
    }

    if (days === 1) {
        return t('common.time.yesterday');
    }

    const isThisYear = new Date(epochMs).getFullYear() === new Date(now).getFullYear();
    const options: Intl.DateTimeFormatOptions = isThisYear
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' };

    return formatDateWithIn(getFormatLocale(), epochMs, options);
}

// Month headers of the session's list: 'YYYY-MM' → "November 2026".
export function formatMonth(month: string): string {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (!match) {
        return t('common.time.noDate');
    }

    const start = new Date(Number(match[1]), Number(match[2]) - 1, 1).getTime();

    return formatDateWithIn(getFormatLocale(), start, { month: 'long', year: 'numeric' });
}

// Day headers (GL-03): 'YYYY-MM-DD' or 'no-date'.
export function formatDay(day: string, now: number = Date.now()): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!match) {
        return t('common.time.noDate');
    }

    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const days = Math.round((startOfDay(now) - date.getTime()) / DAY_MS);
    if (days === 0) {
        return t('common.time.today');
    }

    if (days === 1) {
        return t('common.time.yesterday');
    }

    const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };

    return formatDateWithIn(getFormatLocale(), date.getTime(), options);
}

// MD-07: the date a photo was taken, keeping the time zone it was taken in when the file has one.
export function formatTakenAt(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return iso;
    }

    const offset = /([+-]\d{2}:\d{2}|Z)$/.exec(iso)?.[1];

    return offset != null && offset !== 'Z'
        ? `${formatDateTime(date.getTime())} (UTC${offset})`
        : formatDateTime(date.getTime());
}

// Coordinates keep a point for decimals in every language, so the comma between them stays clear.
export function formatCoordinates(latitude: number, longitude: number): string {
    return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

function startOfDay(epochMs: number): number {
    const date = new Date(epochMs);
    date.setHours(0, 0, 0, 0);

    return date.getTime();
}
