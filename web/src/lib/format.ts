// Times, durations and sizes as people read them. Times and dates follow the settings timeFormat,
// dateFormat (Settings, Appearance) and weekStart (Settings, Scheduling) through the one formatter they share with the
// server (src/shared/time-format.ts); the root sets them as the settings load (setTimePrefs).
import {
  type ClockOptions,
  clockText,
  type DateOptions,
  dateText,
  dateTimeText,
  type TimePrefs,
} from '@shared/time-format';

type Stamp = number | null | undefined;

let prefs: TimePrefs = {};
/** The settings that write times; the root passes them in as they load and change. */
export function setTimePrefs(next: TimePrefs): void {
  prefs = next;
}
/** The language times are written in when a caller names none: the browser's. */
export const language = (): string => Intl.DateTimeFormat().resolvedOptions().locale;

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

function day(date: Date, now: Date, locale?: string): string {
  return dateText(date.getTime(), prefs, { now: now.getTime() }, locale ?? language());
}

/** The settings that write times now (lib/format-when.ts reads them). */
export const timePrefsNow = (): TimePrefs => prefs;

/** How long ago, in the largest unit that reads naturally ("3 h ago"). */
export function ago(ms: Stamp, now: number, locale?: string): string {
  if (!ms) return '';
  const s = Math.max(0, now - ms) / 1000;
  if (s < 90) return 'just now';
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(s / 3600);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(s / 86400);
  if (days < 14) return `${days} d ago`;
  return day(new Date(ms), new Date(now), locale);
}

/** A clock time, the one way the app writes it: "1:20 PM", "11:31 AM" (or "13:20"). */
export function clockTime(ms: number, locale?: string): string {
  return clockText(ms, prefs, locale ?? language());
}

/** A clock time with its seconds, or a two-digit hour under automatic ("09:05:12 AM"). */
export function formatClock(ms: number, options: ClockOptions & { locale?: string } = {}): string {
  return clockText(ms, prefs, options.locale ?? language(), options);
}

/** A date as the settings write it: "17 Dec", "Thu 17 Dec", "Thursday 17 December". */
export function formatDate(ms: number, options: DateOptions & { locale?: string } = {}): string {
  return dateText(ms, prefs, options, options.locale ?? language());
}

/** A date and a clock time as the settings write them: "17 Dec, 09:05". */
export function formatDateTime(
  ms: number,
  options: DateOptions & ClockOptions & { locale?: string } = {},
): string {
  return dateTimeText(ms, prefs, options, options.locale ?? language());
}

/** A point in time: the clock time today, with the day before that. */
export function stamp(ms: Stamp, now: number, locale?: string): string {
  if (!ms) return '';
  const date = new Date(ms);
  const today = new Date(now);
  const time = clockTime(ms, locale);
  return sameDay(date, today) ? time : `${day(date, today, locale)}, ${time}`;
}

/** A video position or length: 1:05, or 1:02:05 past an hour. */
export function clock(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.round(seconds ?? 0));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** A file size in the unit that keeps the number short. */
export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  if (n < KB) return `${n} B`;
  if (n < MB) return `${(n / KB).toFixed(n < 10 * KB ? 1 : 0)} KB`;
  if (n < GB) return `${(n / MB).toFixed(1)} MB`;
  return `${(n / GB).toFixed(1)} GB`;
}

const three = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

/** A token count: in full under 10,000, otherwise to three figures with k, M or B. */
export function tokens(n: number): string {
  if (n < 10_000) return n.toLocaleString('en-US');
  if (n < 1_000_000) return `${three(n / 1000)} k`;
  if (n < 1_000_000_000) return `${three(n / 1_000_000)} M`;
  return `${three(n / 1_000_000_000)} B`;
}

/** A count of tokens as people say it: 950, 12k, 1.2M (a context's size, the State section). */
export function tokensWords(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${n < 10_000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1000)}k`;
  const m = n / 1_000_000;
  return `${m < 10 ? m.toFixed(1).replace(/\.0$/, '') : Math.round(m)}M`;
}

/** Pixel dimensions, "1440 × 900". */
export function dimensions(width: number | null, height: number | null): string {
  return width && height ? `${width} × ${height}` : '';
}
