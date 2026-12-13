// Local-time range math for the toolbar time filter. Every range follows the
// documented half-open [from, to) semantics and is interpreted in the machine's
// local time zone. Monday is the first day of the week.
import type { SessionFilters, TimePreset } from "../../state";

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

export interface TimeRange {
  from: number | null;
  to: number | null;
}

export function startOfDay(ms = Date.now()): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function addDays(ms: number, days: number): number {
  const date = new Date(ms);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

export function startOfWeek(ms: number): number {
  const start = startOfDay(ms);
  const weekday = (new Date(start).getDay() + 6) % 7; // Monday = 0
  return addDays(start, -weekday);
}

export function startOfMonth(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

export function addMonths(ms: number, months: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth() + months, 1).getTime();
}

/** Parses `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm[:ss]` as LOCAL time. */
export function parseLocalInput(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const match = text.match(LOCAL_INPUT);
  if (!match) {
    const fallback = Date.parse(text);
    return Number.isNaN(fallback) ? null : fallback;
  }
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour ?? 0),
    Number(minute ?? 0),
    Number(second ?? 0),
    0,
  );
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

/** Formats epoch ms for a `datetime-local` input (local time). */
export function toDatetimeLocal(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "";
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export function formatShortDate(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

export function timePresetRange(
  preset: TimePreset,
  customFrom: string,
  customTo: string,
  now = Date.now(),
): TimeRange {
  const today = startOfDay(now);
  switch (preset) {
    case "today":
      return { from: today, to: addDays(today, 1) };
    case "yesterday":
      return { from: addDays(today, -1), to: today };
    case "7d":
      return { from: addDays(today, -6), to: addDays(today, 1) };
    case "30d":
      return { from: addDays(today, -29), to: addDays(today, 1) };
    case "this_week": {
      const week = startOfWeek(now);
      return { from: week, to: addDays(week, 7) };
    }
    case "last_week": {
      const week = startOfWeek(now);
      return { from: addDays(week, -7), to: week };
    }
    case "this_month": {
      const month = startOfMonth(now);
      return { from: month, to: addMonths(month, 1) };
    }
    case "last_month": {
      const month = startOfMonth(now);
      return { from: addMonths(month, -1), to: month };
    }
    case "custom": {
      const from = parseLocalInput(customFrom);
      const to = parseLocalInput(customTo);
      return { from, to };
    }
    default:
      return { from: null, to: null };
  }
}

export function resolveTimeRange(filters: SessionFilters): TimeRange {
  return timePresetRange(filters.timePreset, filters.customFrom, filters.customTo);
}

/** Short label used by the custom pill and the active-filter chip. */
export function describeCustomRange(filters: SessionFilters): string {
  const { from, to } = resolveTimeRange(filters);
  if (from !== null && to !== null) return `${formatShortDate(from)}–${formatShortDate(to)}`;
  if (from !== null) return `${formatShortDate(from)}–`;
  if (to !== null) return `–${formatShortDate(to)}`;
  return "";
}
