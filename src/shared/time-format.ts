// How Vitrine writes a time and a date, by the settings `timeFormat`, `dateFormat` and `weekStart`
// (Settings, Scheduling): the one place, used by the web app's `lib/format.ts` and by the server's
// own texts (a reminder's Inbox notification). `auto` follows the browser's language where there
// is one (the web app passes it) and is 24 hour, "16 Dec" where there is none (the server).
import type { DateFormat, TimeFormat, WeekStart } from './types.ts';

export interface TimePrefs {
  timeFormat?: TimeFormat | null;
  dateFormat?: DateFormat | null;
  weekStart?: WeekStart | null;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number) => String(n).padStart(2, '0');

export interface ClockOptions {
  /** With the seconds: "13:20:05". */
  seconds?: boolean;
  /** The hour in two digits where the language writes one digit ("09:05 AM"), under automatic only. */
  twoDigitHour?: boolean;
}

const clockParts = (options: ClockOptions): Intl.DateTimeFormatOptions => ({
  hour: options.twoDigitHour ? '2-digit' : 'numeric',
  minute: '2-digit',
  ...(options.seconds ? { second: '2-digit' } : {}),
});

/** A clock time: "13:20", "1:20 PM", or as the language writes it. */
export function clockText(
  ms: number,
  prefs: TimePrefs,
  locale?: string,
  options: ClockOptions = {},
): string {
  const d = new Date(ms);
  const format = prefs.timeFormat ?? 'auto';
  const seconds = options.seconds ? `:${two(d.getSeconds())}` : '';
  if (format === '24h' || (format === 'auto' && locale === undefined)) {
    return `${two(d.getHours())}:${two(d.getMinutes())}${seconds}`;
  }
  if (format === '12h') {
    const h = d.getHours() % 12 || 12;
    return `${h}:${two(d.getMinutes())}${seconds} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  }
  return d.toLocaleTimeString(locale, clockParts(options));
}

export interface DateOptions {
  /** Start with the weekday ("Thu 17 Dec"). */
  weekday?: boolean;
  /** Show the year: always, never, or only when it is not this year (`now`'s). Default auto. */
  year?: 'always' | 'never' | 'auto';
  /** The weekday and the month in full ("Thursday 17 December"). */
  long?: boolean;
  now?: number;
}

const LONG_MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
const LONG_DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');

const showsYear = (d: Date, options: DateOptions) =>
  options.year === 'always' ||
  (options.year !== 'never' &&
    new Date(options.now ?? Date.now()).getFullYear() !== d.getFullYear());

const dateParts = (d: Date, options: DateOptions): Intl.DateTimeFormatOptions => ({
  ...(options.weekday ? { weekday: options.long ? 'long' : 'short' } : {}),
  day: 'numeric',
  month: options.long ? 'long' : 'short',
  ...(showsYear(d, options) ? { year: 'numeric' } : {}),
});

/** A date: "17 Dec", "Dec 17, 2027", "2026-12-17", with the weekday first when asked. */
export function dateText(
  ms: number,
  prefs: TimePrefs,
  options: DateOptions = {},
  locale?: string,
): string {
  const d = new Date(ms);
  const format = prefs.dateFormat ?? 'auto';
  const showYear = showsYear(d, options);
  const day = (options.long ? LONG_DAYS : SHORT_DAYS)[d.getDay()];
  const mon = (options.long ? LONG_MONTHS : SHORT_MONTHS)[d.getMonth()];
  if (format === 'yyyy-MM-dd') {
    const iso = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    return options.weekday ? `${day} ${iso}` : iso;
  }
  if (format === 'MMM d, yyyy') {
    const text = `${mon} ${d.getDate()}${showYear ? `, ${d.getFullYear()}` : ''}`;
    return options.weekday ? `${day}, ${text}` : text;
  }
  if (format === 'd MMM yyyy' || locale === undefined) {
    const text = `${d.getDate()} ${mon}${showYear ? ` ${d.getFullYear()}` : ''}`;
    return options.weekday ? `${day} ${text}` : text;
  }
  return d.toLocaleDateString(locale, dateParts(d, options));
}

/** A date and a clock time as one text: "17 Dec 09:05", or as the language writes the two together. */
export function dateTimeText(
  ms: number,
  prefs: TimePrefs,
  options: DateOptions & ClockOptions = {},
  locale?: string,
): string {
  const auto = (prefs.dateFormat ?? 'auto') === 'auto' && (prefs.timeFormat ?? 'auto') === 'auto';
  if (auto && locale !== undefined) {
    const d = new Date(ms);
    return d.toLocaleString(locale, { ...dateParts(d, options), ...clockParts(options) });
  }
  return `${dateText(ms, prefs, options, locale)} ${clockText(ms, prefs, locale, options)}`;
}

/** A date and time: "Thu 17 Dec 09:00". */
export function whenText(ms: number, prefs: TimePrefs, now?: number, locale?: string): string {
  return `${dateText(ms, prefs, { weekday: true, now }, locale)} ${clockText(ms, prefs, locale)}`;
}
