import type { FormattedValue } from './translationTypes.js';

// Numbers, sizes, speeds, times and dates in a given locale, through Intl and with no words, so format.ts and the
// translator's formatted values share them. Sizes use decimal units, as phones do; the units stay as they are
// in every language (B, kB, MB, GB, TB).

const SIZE_UNITS = Object.freeze(['B', 'kB', 'MB', 'GB', 'TB']);

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function numberFormat(locale: string, digits?: number): Intl.NumberFormat {
    const cacheKey = `${locale}|${digits ?? ''}`;
    let format = numberFormats.get(cacheKey);
    if (format == null) {
        format = new Intl.NumberFormat(
            locale,
            digits == null ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits },
        );
        numberFormats.set(cacheKey, format);
    }

    return format;
}

// Greek clocks read 24-hour, "14:05", as people in Greece write the time, rather than Intl's "2:05 μ.μ.".
const TWENTY_FOUR_HOUR_LANGUAGES = ['el'];

function withClock(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions {
    const showsTime = options.hour != null || options.timeStyle != null;
    const language = locale.split('-')[0] ?? locale;

    return showsTime && TWENTY_FOUR_HOUR_LANGUAGES.includes(language) ? { ...options, hourCycle: 'h23' } : options;
}

function dateFormat(locale: string, name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const cacheKey = `${locale}|${name}`;
    let format = dateFormats.get(cacheKey);
    if (format == null) {
        format = new Intl.DateTimeFormat(locale, withClock(locale, options));
        dateFormats.set(cacheKey, format);
    }

    return format;
}

export function formatNumberIn(locale: string, value: number, digits?: number): string {
    return numberFormat(locale, digits).format(value);
}

export function formatSizeIn(locale: string, bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 1000) {
        const whole = Number.isFinite(bytes) ? Math.max(0, Math.round(bytes)) : 0;

        return `${formatNumberIn(locale, whole)} B`;
    }

    const exponent = Math.min(Math.floor(Math.log10(bytes) / 3), SIZE_UNITS.length - 1);
    const value = bytes / 1000 ** exponent;

    return `${formatNumberIn(locale, value, value >= 100 ? 0 : 1)} ${SIZE_UNITS[exponent]}`;
}

export function formatSpeedIn(locale: string, bytesPerSecond: number): string {
    return `${formatSizeIn(locale, bytesPerSecond)}/s`;
}

export function formatTimeIn(locale: string, epochMs: number): string {
    return dateFormat(locale, 'time', { hour: '2-digit', minute: '2-digit' }).format(epochMs);
}

export function formatDateIn(locale: string, epochMs: number): string {
    return dateFormat(locale, 'date', { dateStyle: 'medium' }).format(epochMs);
}

export function formatDateTimeIn(locale: string, epochMs: number): string {
    return dateFormat(locale, 'dateTime', { dateStyle: 'medium', timeStyle: 'short' }).format(epochMs);
}

export function formatDateWithIn(locale: string, epochMs: number, options: Intl.DateTimeFormatOptions): string {
    return dateFormat(locale, JSON.stringify(options), options).format(epochMs);
}

export function isFormattedValue(value: object): value is FormattedValue {
    return 'size' in value || 'speed' in value || 'time' in value || 'date' in value || 'dateTime' in value;
}

export function formatValueIn(locale: string, value: FormattedValue): string {
    if ('size' in value) {
        return formatSizeIn(locale, value.size);
    }

    if ('speed' in value) {
        return formatSpeedIn(locale, value.speed);
    }

    if ('time' in value) {
        return formatTimeIn(locale, value.time);
    }

    if ('date' in value) {
        return formatDateIn(locale, value.date);
    }

    return formatDateTimeIn(locale, value.dateTime);
}
