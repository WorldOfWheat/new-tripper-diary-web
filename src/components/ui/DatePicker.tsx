"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo, useId } from "react";
import { ChevronLeft, ChevronRight, Calendar } from "@/components/ui/icons";
import { getLocale, t } from "@/lib/i18n";

interface DatePickerProps {
    value: string; // YYYY-MM-DD
    onChange: (value: string) => void;
    label?: string;
    className?: string;
    highlightedDates?: Set<string>; // Set of "YYYY-MM-DD" strings to highlight
    onOpen?: () => void; // Called when the calendar dialog opens
}

function daysInMonth(year: number, month: number): number {
    return new Date(year, month + 1, 0).getDate();
}

function firstDayOfMonth(year: number, month: number): number {
    return new Date(year, month, 1).getDay();
}

function parseDate(iso: string): Date {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
}

function formatDate(year: number, month: number, day: number): string {
    return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Format a date to a locale-friendly display string */
function formatDisplayDate(iso: string, locale: string): string {
    try {
        const d = parseDate(iso);
        return new Intl.DateTimeFormat(locale, {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).format(d);
    } catch {
        const [y, m, day] = iso.split("-");
        return `${y}-${m}-${day}`;
    }
}

/** Format a date to a locale-friendly full date string (for aria-label) */
function formatAriaDate(iso: string, locale: string): string {
    try {
        const d = parseDate(iso);
        return new Intl.DateTimeFormat(locale, {
            year: "numeric",
            month: "long",
            day: "numeric",
            weekday: "long",
        }).format(d);
    } catch {
        return iso;
    }
}

/** Get locale-aware short weekday names */
function getWeekdayNames(locale: string): string[] {
    try {
        const formatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
        const days: string[] = [];
        for (let i = 1; i <= 7; i++) {
            const d = new Date(2024, 0, i);
            days.push(formatter.format(d));
        }
        return [days[6], ...days.slice(0, 6)];
    } catch {
        return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    }
}

/** Get locale-aware full weekday names */
function getWeekdayNamesFull(locale: string): string[] {
    try {
        const formatter = new Intl.DateTimeFormat(locale, { weekday: "long" });
        const days: string[] = [];
        for (let i = 1; i <= 7; i++) {
            days.push(formatter.format(new Date(2024, 0, i)));
        }
        return [days[6], ...days.slice(0, 6)];
    } catch {
        return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    }
}

/** Get locale-aware month names */
function getMonthNames(locale: string): string[] {
    try {
        const formatter = new Intl.DateTimeFormat(locale, { month: "long" });
        const months: string[] = [];
        for (let i = 0; i < 12; i++) {
            months.push(formatter.format(new Date(2024, i, 1)));
        }
        return months;
    } catch {
        return [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December",
        ];
    }
}

export function DatePicker({ value, onChange, label, className = "", highlightedDates, onOpen }: DatePickerProps) {
    const [open, setOpen] = useState(false);
    // Initialise the calendar view from the selected value (or today) so the
    // first render is already correct — no setState inside an effect.
    const [viewYear, setViewYear] = useState(() =>
        value ? parseDate(value).getFullYear() : new Date().getFullYear(),
    );
    const [viewMonth, setViewMonth] = useState(() =>
        value ? parseDate(value).getMonth() : new Date().getMonth(),
    );
    const [focusedDay, setFocusedDay] = useState<number | null>(null);
    // Tracks the (open, value) pair the view was last synced to. When it
    // changes we adjust the view during render instead of in an effect.
    const [syncedTo, setSyncedTo] = useState<string | null>(null);
    const ref = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const calendarRef = useRef<HTMLDivElement>(null);
    const dayRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
    const openCalledRef = useRef(false);

    const locale = useMemo(() => {
        const l = getLocale();
        return l === "zh-TW" ? "zh-TW" : "en-US";
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const weekdays = useMemo(() => getWeekdayNames(locale), [locale]);
    const weekdaysFull = useMemo(() => getWeekdayNamesFull(locale), [locale]);
    const months = useMemo(() => getMonthNames(locale), [locale]);

    const today = new Date();
    const todayStr = formatDate(today.getFullYear(), today.getMonth(), today.getDate());

    // Generate unique ID for ARIA relationships. `useId` is SSR-safe and
    // pure, unlike Math.random() inside useMemo.
    const calendarId = `datepicker-${useId()}`;
    const labelId = `${calendarId}-label`;

    // Compute days array for the current view
    const daysGrid = useMemo(() => {
        const dim = daysInMonth(viewYear, viewMonth);
        const startDay = firstDayOfMonth(viewYear, viewMonth);
        const days: (number | null)[] = [];
        for (let i = 0; i < startDay; i++) days.push(null);
        for (let i = 1; i <= dim; i++) days.push(i);
        return days;
    }, [viewYear, viewMonth]);

    // Sync the calendar view to the selected month (or today) whenever the
    // picker opens or the value changes. Adjusting state during render is the
    // React-recommended alternative to a setState-in-effect.
    const syncKey = `${open}:${value ?? ""}`;
    if (open && syncedTo !== syncKey) {
        setSyncedTo(syncKey);
        const d = value ? parseDate(value) : new Date();
        setViewYear(d.getFullYear());
        setViewMonth(d.getMonth());
    }

    // Notify parent when calendar opens (once per open)
    useEffect(() => {
        if (open && !openCalledRef.current) {
            openCalledRef.current = true;
            onOpen?.();
        }
        if (!open) {
            openCalledRef.current = false;
        }
    }, [open, onOpen]);

    // Focus management when calendar opens. The day to focus is derived from
    // the current value, so it is computed during render rather than stored
    // via setState inside an effect.
    const focusDay = value ? parseDate(value).getDate() : today.getDate();
    useEffect(() => {
        if (!open) {
            dayRefs.current.clear();
            return;
        }
        const timer = setTimeout(() => {
            const btn = dayRefs.current.get(focusDay);
            if (btn) {
                btn.focus();
            } else {
                calendarRef.current?.focus();
            }
        }, 50);
        return () => clearTimeout(timer);
    }, [open, focusDay]);

    // Close on click outside
    useEffect(() => {
        if (!open) return;
        const handleClick = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClick);
        return () => document.removeEventListener("mousedown", handleClick);
    }, [open]);

    // Close on Escape
    useEffect(() => {
        if (!open) return;
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener("keydown", handleKey);
        return () => document.removeEventListener("keydown", handleKey);
    }, [open]);

    const prevMonth = useCallback(() => {
        setFocusedDay(null);
        if (viewMonth === 0) {
            setViewYear((y) => y - 1);
            setViewMonth(11);
        } else {
            setViewMonth((m) => m - 1);
        }
    }, [viewMonth]);

    const nextMonth = useCallback(() => {
        setFocusedDay(null);
        if (viewMonth === 11) {
            setViewYear((y) => y + 1);
            setViewMonth(0);
        } else {
            setViewMonth((m) => m + 1);
        }
    }, [viewMonth]);

    const handleSelect = useCallback((day: number) => {
        const iso = formatDate(viewYear, viewMonth, day);
        onChange(iso);
        setOpen(false);
        triggerRef.current?.focus();
    }, [viewYear, viewMonth, onChange]);

    const handleToday = useCallback(() => {
        const d = new Date();
        onChange(formatDate(d.getFullYear(), d.getMonth(), d.getDate()));
        setOpen(false);
        triggerRef.current?.focus();
    }, [onChange]);

    // Keyboard navigation within the calendar grid
    const handleDayKeyDown = useCallback((e: React.KeyboardEvent, day: number) => {
        let handled = true;
        switch (e.key) {
            case "ArrowRight": {
                const next = day + 1;
                const dim = daysInMonth(viewYear, viewMonth);
                if (next <= dim) {
                    setFocusedDay(next);
                    dayRefs.current.get(next)?.focus();
                }
                break;
            }
            case "ArrowLeft": {
                const prev = day - 1;
                if (prev >= 1) {
                    setFocusedDay(prev);
                    dayRefs.current.get(prev)?.focus();
                }
                break;
            }
            case "ArrowDown": {
                const next = day + 7;
                const dim = daysInMonth(viewYear, viewMonth);
                if (next <= dim) {
                    setFocusedDay(next);
                    dayRefs.current.get(next)?.focus();
                }
                break;
            }
            case "ArrowUp": {
                const prev = day - 7;
                if (prev >= 1) {
                    setFocusedDay(prev);
                    dayRefs.current.get(prev)?.focus();
                }
                break;
            }
            case "Home":
                setFocusedDay(1);
                dayRefs.current.get(1)?.focus();
                break;
            case "End": {
                const dim = daysInMonth(viewYear, viewMonth);
                setFocusedDay(dim);
                dayRefs.current.get(dim)?.focus();
                break;
            }
            case "Escape":
                setOpen(false);
                triggerRef.current?.focus();
                break;
            default:
                handled = false;
        }
        if (handled) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, [viewYear, viewMonth]);

    // Build a lookup of which days are in each grid cell position
    const grid = useMemo(() => {
        const rows: { day: number | null; pos: number }[][] = [];
        for (let w = 0; w < daysGrid.length; w += 7) {
            const weekDays = daysGrid.slice(w, w + 7);
            rows.push(weekDays.map((day, i) => ({ day, pos: w + i })));
        }
        return rows;
    }, [daysGrid]);

    const displayDate = value ? formatDisplayDate(value, locale) : "";

    return (
        <div ref={ref} data-testid="date-picker" className={`relative inline-block ${className}`}>
            {/* Trigger button */}
            <button
                ref={triggerRef}
                data-testid="date-picker-trigger"
                type="button"
                onClick={() => setOpen(!open)}
                aria-label={label ? `${label}, ${displayDate}` : t("datepicker.date_label", { date: displayDate })}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-controls={calendarId}
                className={`
                    flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400 
                    bg-transparent border border-purple-200 dark:border-purple-800 
                    rounded-lg px-3 py-1.5 
                    focus:outline-none focus:ring-2 focus:ring-purple-400
                    hover:border-purple-400 dark:hover:border-purple-600
                    transition-colors
                    ${open ? "ring-2 ring-purple-400 border-purple-400" : ""}
                `}
            >
                <Calendar className="h-4 w-4 text-purple-400" aria-hidden="true" />
                <span>{displayDate}</span>
            </button>

            {/* Calendar dialog */}
            {open && (
                <div
                    ref={calendarRef}
                    id={calendarId}
                    data-testid="date-picker-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label={t("diary.editor.date")}
                    aria-labelledby={labelId}
                    tabIndex={-1}
                    className="absolute top-full left-0 mt-2 z-50 outline-none"
                >
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-purple-200 dark:border-purple-800 p-4 w-72 psychedelic-border">
                        {/* Month/Year header */}
                        <div className="flex items-center justify-between mb-3">
                            <button
                                type="button"
                                data-testid="date-picker-prev-month-button"
                                onClick={prevMonth}
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors focus:outline-none focus:ring-2 focus:ring-purple-400"
                                aria-label={t("datepicker.previous_month", {
                                    month: months[viewMonth === 0 ? 11 : viewMonth - 1],
                                    year: viewMonth === 0 ? viewYear - 1 : viewYear,
                                })}
                            >
                                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                            </button>
                            <span
                                id={labelId}
                                className="text-sm font-semibold text-zinc-800 dark:text-zinc-200"
                                aria-live="polite"
                                aria-atomic="true"
                            >
                                {months[viewMonth]} {viewYear}
                            </span>
                            <button
                                type="button"
                                data-testid="date-picker-next-month-button"
                                onClick={nextMonth}
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors focus:outline-none focus:ring-2 focus:ring-purple-400"
                                aria-label={t("datepicker.next_month", {
                                    month: months[viewMonth === 11 ? 0 : viewMonth + 1],
                                    year: viewMonth === 11 ? viewYear + 1 : viewYear,
                                })}
                            >
                                <ChevronRight className="h-5 w-5" aria-hidden="true" />
                            </button>
                        </div>

                        {/* Calendar grid */}
                        <div role="grid" aria-label={`${months[viewMonth]} ${viewYear}`}>
                            {/* Weekday headers - CSS grid for perfect alignment */}
                            <div role="row" className="grid grid-cols-7 gap-0.5 mb-1">
                                {weekdays.map((wd, i) => (
                                    <div
                                        key={wd}
                                        role="columnheader"
                                        aria-label={weekdaysFull[i]}
                                        className="flex items-center justify-center h-8 text-xs font-semibold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider"
                                    >
                                        {wd.slice(0, 2)}
                                    </div>
                                ))}
                            </div>

                            {/* Calendar rows */}
                            {grid.map((row, ri) => (
                                <div key={ri} role="row" className="grid grid-cols-7 gap-0.5">
                                    {row.map(({ day, pos }) => {
                                        if (day === null) {
                                            return (
                                                <div key={`e-${pos}`} role="gridcell" />
                                            );
                                        }
                                        const dateStr = formatDate(viewYear, viewMonth, day);
                                        const isSelected = value === dateStr;
                                        const isToday = dateStr === todayStr;
                                        const isFocused = focusedDay === day;
                                        const hasEntry = highlightedDates?.has(dateStr);
                                        const ariaLabel = formatAriaDate(dateStr, locale)
                                            + (hasEntry
                                                ? (highlightedDates && highlightedDates.size > 1
                                                    ? t("datepicker.has_entries")
                                                    : t("datepicker.has_entry"))
                                                : '');

                                        return (
                                            <div key={day} role="gridcell">
                                                <button
                                                    ref={(el) => {
                                                        if (el) dayRefs.current.set(day, el);
                                                        else dayRefs.current.delete(day);
                                                    }}
                                                    type="button"
                                                    data-testid={`date-picker-day-${dateStr}`}
                                                    tabIndex={isFocused ? 0 : -1}
                                                    onClick={() => handleSelect(day)}
                                                    onKeyDown={(e) => handleDayKeyDown(e, day)}
                                                    aria-label={ariaLabel}
                                                    aria-current={isSelected ? "date" : undefined}
                                                    className={`w-full aspect-square rounded-lg text-sm font-medium transition-all duration-150 relative
                                                        ${isSelected
                                                            ? "bg-gradient-to-r from-purple-600 via-pink-500 to-orange-400 text-white shadow-md scale-105"
                                                            : isToday
                                                                ? "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-700"
                                                                : "text-zinc-700 dark:text-zinc-300 hover:bg-purple-50 dark:hover:bg-purple-900/20"
                                                        }
                                                        focus:outline-none focus:ring-2 focus:ring-purple-400
                                                        ${isFocused ? "ring-2 ring-purple-400" : ""}
                                                    `}
                                                >
                                                    {day}
                                                    {hasEntry && !isSelected && (
                                                        <span
                                                            className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-purple-400 dark:bg-purple-300"
                                                            aria-hidden="true"
                                                        />
                                                    )}
                                                    {hasEntry && isSelected && (
                                                        <span
                                                            className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-white/70"
                                                            aria-hidden="true"
                                                        />
                                                    )}
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}
                        </div>

                        {/* Today button */}
                        <div className="mt-3 pt-3 border-t border-purple-100 dark:border-purple-800/30 text-center">
                            <button
                                type="button"
                                data-testid="date-picker-today-button"
                                onClick={handleToday}
                                className="text-xs font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 transition-colors px-3 py-1 rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20 focus:outline-none focus:ring-2 focus:ring-purple-400"
                            >
                                {t("common.today")}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}