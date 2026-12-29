// Reminders' and events' times (docs/scheduling.md, "Reminders and events"): wall-clock time in a
// named zone, a repeat's next occurrence, the quick entry's "tomorrow 9 Review the notes" and the
// snooze choices. Plain functions with a fixed "now", tested by tables (tests/reminder-times.test.ts);
// shared by the server, the command and the web app.
import { parseWhen } from './when.ts';

const DAY = 86_400_000;

/** How a reminder or event comes again: every n days, weeks (on some weekdays), months or years. */
export type RepeatUnit = 'day' | 'week' | 'month' | 'year';
export interface Repeat {
  unit: RepeatUnit;
  /** Every n units, 1 or more. */
  n: number;
  /** For week: the weekdays, 0 Sunday to 6 Saturday; absent: the first one's weekday. */
  days?: number[];
}

/** The machine's zone, as Intl names it. */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A date and clock time on a wall, month 0 to 11; `dow` 0 Sunday. */
export interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  dow: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    formats.set(tz, f);
  }
  return f;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What a wall clock in `tz` shows at `ms`. */
export function wallOf(ms: number, tz: string): Wall & { s: number } {
  const parts: Record<string, string> = {};
  for (const p of format(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return {
    y: Number(parts.year),
    m: Number(parts.month) - 1,
    d: Number(parts.day),
    h: Number(parts.hour) % 24,
    min: Number(parts.minute),
    s: Number(parts.second),
    dow: WEEKDAY_SHORT.indexOf(parts.weekday ?? ''),
  };
}

/** How far `tz` is ahead of UTC at `ms`. */
function offset(ms: number, tz: string): number {
  const w = wallOf(ms, tz);
  return Date.UTC(w.y, w.m, w.d, w.h, w.min, w.s) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a wall clock in `tz` shows this date and time. A time a daylight-saving change skips
 * becomes the first valid time after it (02:30 on the spring-forward night is 03:30), as Date does;
 * a time shown twice (fall back) is the first of the two.
 */
export function instantOf(w: Pick<Wall, 'y' | 'm' | 'd' | 'h' | 'min'>, tz: string): number {
  const guess = Date.UTC(w.y, w.m, w.d, w.h, w.min);
  const before = guess - offset(guess - DAY / 2, tz);
  const after = guess - offset(guess + DAY / 2, tz);
  const shows = (ms: number) => {
    const s = wallOf(ms, tz);
    return s.y === w.y && s.m === w.m && s.d === w.d && s.h === w.h && s.min === w.min;
  };
  const found = [before, after].filter(shows);
  if (found.length > 0) return Math.min(...found);
  return before;
}

/** A calendar date's parts, from days since 1970 (no zone: a plain count of days). */
function dateOf(days: number): { y: number; m: number; d: number; dow: number } {
  const dt = new Date(days * DAY);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth(), d: dt.getUTCDate(), dow: dt.getUTCDay() };
}
const daysOf = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m, d) / DAY);
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** Days since 1970 of the Monday that starts the week of `days`. */
const mondayOf = (days: number) => days - ((dateOf(days).dow + 6) % 7);

/** Whether a repeat with this first date falls on a date (days since 1970). */
function falls(rule: Repeat, first: Wall, day: number): boolean {
  const date = dateOf(day);
  const start = daysOf(first.y, first.m, first.d);
  const n = Math.max(1, Math.floor(rule.n));
  switch (rule.unit) {
    case 'day':
      return (day - start) % n === 0;
    case 'week': {
      const days = rule.days && rule.days.length > 0 ? rule.days : [first.dow];
      if (!days.includes(date.dow)) return false;
      return Math.round((mondayOf(day) - mondayOf(start)) / 7) % n === 0;
    }
    case 'month': {
      const months = (date.y - first.y) * 12 + (date.m - first.m);
      return months % n === 0 && date.d === Math.min(first.d, daysIn(date.y, date.m));
    }
    case 'year':
      return (
        (date.y - first.y) % n === 0 &&
        date.m === first.m &&
        date.d === Math.min(first.d, daysIn(date.y, date.m))
      );
  }
}

/**
 * The first occurrence of a repeat after `after`, at the first one's wall-clock time in `tz` (09:00
 * stays 09:00 across a daylight-saving change); on the month's end a 31st comes on the 30th or the
 * 28th and back on the 31st. Null when none comes within the rule's span (a bad rule).
 */
export function nextOccurrence(
  rule: Repeat,
  first: number,
  after: number,
  tz: string,
): number | null {
  const start = wallOf(first, tz);
  const from = wallOf(Math.max(first, after), tz);
  const n = Math.max(1, Math.floor(rule.n));
  const span = { day: n + 1, week: 7 * n + 7, month: 31 * n + 31, year: 366 * n + 366 }[rule.unit];
  const firstDay = daysOf(from.y, from.m, from.d);
  for (let day = firstDay; day <= firstDay + span; day++) {
    if (!falls(rule, start, day)) continue;
    const date = dateOf(day);
    const at = instantOf({ ...date, h: start.h, min: start.min }, tz);
    if (at > after && at >= first) return at;
  }
  return null;
}

// ------------------------------------------------------------------ words

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const sameDays = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);

/** A repeat as one says it: every day, every weekday, every Mon and Thu, every 2 weeks. */
export function repeatWords(rule: Repeat): string {
  const n = Math.max(1, Math.floor(rule.n));
  const unit = n === 1 ? rule.unit : `${n} ${rule.unit}s`;
  if (rule.unit === 'week' && rule.days && rule.days.length > 0) {
    if (n === 1 && sameDays(rule.days, WEEKDAYS)) return 'every weekday';
    const names = [...rule.days].sort().map((d) => DAY_NAMES[d] ?? '');
    const list =
      names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    return n === 1 ? `every ${list}` : `every ${n} weeks on ${list}`;
  }
  return `every ${unit}`;
}

/** A stored repeat (JSON), or null when absent or not one. */
export function readRepeat(raw: string | null | undefined): Repeat | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Repeat>;
    if (!v || !['day', 'week', 'month', 'year'].includes(v.unit ?? '')) return null;
    const n = Number(v.n);
    if (!Number.isInteger(n) || n < 1 || n > 99) return null;
    const days = Array.isArray(v.days)
      ? v.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : undefined;
    return { unit: v.unit as RepeatUnit, n, ...(days && days.length > 0 ? { days } : {}) };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ typing them

const NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const dayIndex = (word: string): number =>
  word.length >= 3 ? NAMES.findIndex((n) => n.startsWith(word)) : -1;

const REPEAT_HOW =
  'every day, every weekday, every mon, every mon,thu, every week, every 2 weeks, every month, every year';

/**
 * A repeat as typed: `daily`, `weekdays`, `weekly`, `monthly`, `yearly`, `every day`, `every
 * weekday`, `every mon` or `every mon,thu`, `every week`, `every 2 weeks`, `every 3 days`,
 * `every month`, `every year`. Null when the text is not one; the error says what is.
 */
export function parseRepeat(input: string): { repeat: Repeat } | { error: string } {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ');
  const plain: Record<string, Repeat> = {
    daily: { unit: 'day', n: 1 },
    weekdays: { unit: 'week', n: 1, days: WEEKDAYS },
    weekly: { unit: 'week', n: 1 },
    monthly: { unit: 'month', n: 1 },
    yearly: { unit: 'year', n: 1 },
    'every day': { unit: 'day', n: 1 },
    'every weekday': { unit: 'week', n: 1, days: WEEKDAYS },
    'every week': { unit: 'week', n: 1 },
    'every month': { unit: 'month', n: 1 },
    'every year': { unit: 'year', n: 1 },
  };
  const known = plain[text];
  if (known) return { repeat: known };
  const every = /^every (\d{1,2}) (day|week|month|year)s?$/.exec(text);
  if (every) {
    const n = Number(every[1]);
    if (n < 1) return { error: `not a repeat: ${input.trim()} (${REPEAT_HOW})` };
    return { repeat: { unit: every[2] as RepeatUnit, n } };
  }
  const named = /^every ([a-z]+(?:\s*,\s*[a-z]+|\s+and\s+[a-z]+)*)$/.exec(text);
  if (named?.[1]) {
    const days = named[1].split(/\s*,\s*|\s+and\s+/).map(dayIndex);
    if (days.every((d) => d >= 0)) {
      return { repeat: { unit: 'week', n: 1, days: [...new Set(days)].sort() } };
    }
  }
  return { error: `not a repeat: ${input.trim()} (${REPEAT_HOW})` };
}

/** A repeat followed by a clock time, "every weekday 9", and its first time after now. */
function repeatWithTime(
  text: string,
  now: number,
  tz: string,
): { at: number; repeat: Repeat } | null {
  const words = text.split(' ');
  const time = words.at(-1) ?? '';
  const ruleText = words.slice(0, -1).join(' ');
  if (!ruleText) return null;
  const rule = parseRepeat(ruleText);
  const clock = parseWhen(time, now);
  if ('error' in rule || 'error' in clock || !/^\d/.test(time)) return null;
  // The first: on chosen weekdays the first such day at that time; else today at that time when
  // still ahead, tomorrow otherwise. The first anchors the rule (a monthly one keeps its date).
  const shown = wallOf(clock.at, tz);
  const today = wallOf(now, tz);
  const anchor = instantOf({ y: today.y, m: today.m, d: today.d, h: shown.h, min: shown.min }, tz);
  if (rule.repeat.unit === 'week' && rule.repeat.days) {
    const at = nextOccurrence({ ...rule.repeat, n: 1 }, anchor - 7 * DAY, now, tz);
    return at === null ? null : { at, repeat: rule.repeat };
  }
  if (anchor > now) return { at: anchor, repeat: rule.repeat };
  const next = dateOf(daysOf(today.y, today.m, today.d) + 1);
  return { at: instantOf({ ...next, h: shown.h, min: shown.min }, tz), repeat: rule.repeat };
}

export type Quick =
  | { at: number; repeat: Repeat | null; title: string; phrase: string }
  | { error: string };

const QUICK_HOW = 'such as "tomorrow 9", "fri 14:00", "in 2h", "17 dec 10:00" or "every weekday 9"';

/** A time phrase: what parseWhen takes, or a repeat and a time ("every weekday 9"). */
export function parseTimePhrase(
  phrase: string,
  now: number,
  tz: string = localZone(),
): { at: number; repeat: Repeat | null } | { error: string } {
  const text = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(every|daily|weekdays|weekly|monthly|yearly)\b/.test(text)) {
    const r = repeatWithTime(text, now, tz);
    return (
      r ?? { error: `not understood: ${phrase.trim()} (a repeat and a time: every weekday 9)` }
    );
  }
  const w = parseWhen(text, now);
  return 'error' in w ? w : { at: w.at, repeat: null };
}

const CONNECTORS = new Set(['at', 'on', 'by']);

/**
 * The quick entry: a title and a time in one line, the time first or last ("tomorrow 9 Review the
 * notes", "Check the deploy at 17:00", "in 2h call back", "every weekday 9 Standup notes"). The
 * longest time phrase wins; a lone number counts as a time only after "at" ("Fix bug 7" is no time).
 * A leading "remind me (to)" is dropped. Refuses a line with no time, or no title, in words.
 */
export function parseQuick(input: string, now: number, tz: string = localZone()): Quick {
  let text = input.trim().replace(/\s+/g, ' ');
  text = text.replace(/^remind me\b\s*(to\b\s*)?/i, '').trim();
  if (!text) return { error: `say what and when, ${QUICK_HOW}` };
  const tokens = text.split(' ');
  let best: {
    at: number;
    repeat: Repeat | null;
    title: string;
    phrase: string;
    size: number;
  } | null = null;
  let passed: string | null = null;
  const tryPhrase = (words: string[], rest: string[]) => {
    if (words.length === 0) return;
    let phraseWords = words;
    let connected = false;
    if (CONNECTORS.has((phraseWords[0] ?? '').toLowerCase())) {
      phraseWords = phraseWords.slice(1);
      connected = true;
    }
    const phrase = phraseWords.join(' ');
    if (!phrase) return;
    // A bare number is a time only after "at": "Fix bug 7" names no time.
    if (/^\d{1,2}$/.test(phrase) && !connected) return;
    const parsed = parseTimePhrase(phrase, now, tz);
    if ('error' in parsed) {
      if (parsed.error.endsWith('has passed') && !passed) passed = parsed.error;
      return;
    }
    let title = rest.join(' ').trim();
    title = title.replace(/^to\s+/i, '').replace(/\s+(at|on|by)$/i, '');
    if (!best || words.length > best.size) {
      best = { ...parsed, title, phrase, size: words.length };
    }
  };
  const most = Math.min(6, tokens.length);
  for (let k = most; k >= 1; k--) {
    tryPhrase(tokens.slice(0, k), tokens.slice(k));
    tryPhrase(tokens.slice(tokens.length - k), tokens.slice(0, tokens.length - k));
  }
  const found = best as {
    at: number;
    repeat: Repeat | null;
    title: string;
    phrase: string;
  } | null;
  if (!found) return { error: passed ?? `no time found in "${text}": add one, ${QUICK_HOW}` };
  if (found.at <= now) return { error: `${found.phrase} has passed` };
  if (!found.title) return { error: `say what to be reminded of, beside ${found.phrase}` };
  return { at: found.at, repeat: found.repeat, title: found.title, phrase: found.phrase };
}

// ------------------------------------------------------------------ snoozing

export type SnoozeChoice = '10m' | '1h' | 'evening' | 'morning';
export const SNOOZE_CHOICES: readonly SnoozeChoice[] = ['10m', '1h', 'evening', 'morning'];
/** The evening and the morning, as clock hours. */
export const EVENING_HOUR = 18;
export const MORNING_HOUR = 9;

/** Until when a To do item can be put off, beside a time of the owner's own. */
export type LaterChoice = '1h' | 'evening' | 'morning' | 'monday';
export const LATER_CHOICES: readonly LaterChoice[] = ['1h', 'evening', 'morning', 'monday'];

/**
 * Until when a choice puts a reminder or a To do item off: 10 minutes, an hour, this evening (18:00
 * today; null once that is less than 10 minutes away), tomorrow morning (09:00 tomorrow), Monday
 * morning (09:00 on the next Monday, never today; on a Sunday the same as tomorrow morning).
 */
export function snoozeUntil(
  choice: SnoozeChoice | LaterChoice,
  now: number,
  tz: string = localZone(),
): number | null {
  const today = wallOf(now, tz);
  switch (choice) {
    case '10m':
      return now + 10 * 60_000;
    case '1h':
      return now + 3_600_000;
    case 'evening': {
      const at = instantOf({ y: today.y, m: today.m, d: today.d, h: EVENING_HOUR, min: 0 }, tz);
      return at - now >= 10 * 60_000 ? at : null;
    }
    case 'morning': {
      const next = dateOf(daysOf(today.y, today.m, today.d) + 1);
      return instantOf({ ...next, h: MORNING_HOUR, min: 0 }, tz);
    }
    case 'monday': {
      const next = dateOf(mondayOf(daysOf(today.y, today.m, today.d)) + 7);
      return instantOf({ ...next, h: MORNING_HOUR, min: 0 }, tz);
    }
  }
}
