/**
 * Date formatting utility.
 * All server timestamps are UTC. This module provides locale-aware formatting.
 */

/** Returns the user's locale string for formatting (e.g. "zh-TW" or "en-US") */
export function getDateFormatLocale(): string {
    if (typeof window === "undefined") return "en-US";
    const stored = localStorage.getItem("tripper_locale");
    if (stored === "zh-TW") return "zh-TW";
    // Detect browser language
    if (navigator.language.startsWith("zh")) return "zh-TW";
    return "en-US";
}

/**
 * Parse an ISO datetime string into a Date object.
 *
 * Server timestamps (SQLite) are stored as UTC but serialized WITHOUT
 * timezone info (e.g., "2026-06-08T09:00:00"). JavaScript's `new Date()`
 * interprets naive ISO strings as LOCAL time, which shifts the displayed
 * time by the UTC offset. To fix this, we append "Z" to force UTC
 * interpretation.
 *
 * - Date-only strings like "2026-06-08" are parsed as local date
 *   components (avoiding the UTC midnight shift issue).
 */
function parseDate(iso: string): Date {
    // Date-only pattern: YYYY-MM-DD — parse as local date
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        const [y, m, d] = iso.split("-").map(Number);
        return new Date(y, m - 1, d);
    }

    // Already has timezone info (ends with Z, +HH:MM, -HH:MM)
    if (/[Z+-]\d{2}:\d{2}$/.test(iso) || iso.endsWith("Z")) {
        return new Date(iso);
    }

    // Naive ISO datetime — treat as UTC by appending Z
    return new Date(iso + "Z");
}

/**
 * Format a date value for display in the user's locale.
 *
 * - For date-only strings like "2026-06-08", parses as local date.
 * - For full ISO datetime strings, treats as UTC and converts to local.
 */
export function formatDate(
    iso: string,
    options?: Intl.DateTimeFormatOptions,
): string {
    const locale = getDateFormatLocale();
    const defaultOptions: Intl.DateTimeFormatOptions = options ?? {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    };

    return parseDate(iso).toLocaleDateString(locale, defaultOptions);
}

/**
 * Format a datetime value with time for display in the user's locale.
 * Treats naive ISO strings as UTC and converts to local time.
 */
export function formatDateTime(
    iso: string,
    options?: Intl.DateTimeFormatOptions,
): string {
    const locale = getDateFormatLocale();
    const defaultOptions: Intl.DateTimeFormatOptions = options ?? {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    };

    return parseDate(iso).toLocaleString(locale, defaultOptions);
}
