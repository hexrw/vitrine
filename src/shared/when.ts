// When something is due, as a person or a session types it: a duration for `vitrine wake --in`,
// a time for `--at`. A fixed grammar with a table of tests (tests/when.test.ts): the phrases are
// few, and a wrong guess about a time is worse than "not understood". Local time, the machine's
// zone; a time a daylight-saving change skips runs at the first valid time after it, as Date does.
// Plain data, no words beyond the refusals, so the web app may use it too.

const UNITS: Record<string, number> = {
  w: 604_800_000,
  d: 86_400_000,
  h: 3_600_000,
  m: 60_000,
  s: 1000,
};
/** Largest first: a duration names each unit once at most, in this order. */
const UNIT_ORDER = 'wdhms';
/** The words a unit is typed as, in English. */
// biome-ignore format: a table
const UNIT_WORDS: Record<string, string> = {
  w: 'w', wk: 'w', wks: 'w', week: 'w', weeks: 'w',
  d: 'd', day: 'd', days: 'd',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
};

/**
 * A duration such as 45m, 2h, 1d, 1h30m, 90s, "6 minutes", "1 hour 30 min", "1 hour and 30
 * minutes", "2 days" or "1 week", in ms; null when it is not one. Whole numbers only, each unit
 * once at most, largest first, with or without spaces.
 */
export function parseDuration(text: string): number | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/(?<=[a-z]) and (?=\d)/g, ' ');
  if (!t) return null;
  const part = /(\d+) ?([a-z]+) ?/y;
  let ms = 0;
  let last = -1;
  while (part.lastIndex < t.length) {
    const found = part.exec(t);
    if (!found) return null;
    const unit = UNIT_WORDS[found[2] ?? ''];
    const rank = unit === undefined ? -1 : UNIT_ORDER.indexOf(unit);
    if (rank <= last) return null;
    last = rank;
    ms += Number(found[1]) * (UNITS[unit ?? ''] ?? 0);
  }
  return ms > 0 ? ms : null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// biome-ignore format: a list
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december',
];

/** The index of the name the word starts, with three letters at least ("fri", "friday"); -1 if none. */
const named = (names: readonly string[], word: string): number =>
  word.length >= 3 ? names.findIndex((n) => n.startsWith(word)) : -1;

/** A clock time: 14:00, 9:30, 9, 9am, 2:30pm; null when it is not one. */
function clockTime(text: string): { h: number; m: number } | null {
  const found = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text);
  if (!found) return null;
  let h = Number(found[1]);
  const m = found[2] === undefined ? 0 : Number(found[2]);
  const half = found[3];
  if (m > 59) return null;
  if (half) {
    if (h < 1 || h > 12) return null;
    if (half === 'am' && h === 12) h = 0;
    if (half === 'pm' && h !== 12) h += 12;
  } else if (h > 23) return null;
  return { h, m };
}

/** A clock time as typed in a form's time field: 14:00, 9:30, 9, 9am, 2:30 pm; null when not one. */
export const parseClock = (text: string): { h: number; m: number } | null =>
  clockTime(text.trim().toLowerCase().replace(/\s+/g, ' '));

const weekday = (word: string): number => named(WEEKDAYS, word);
const month = (word: string): number => named(MONTHS, word);

const at = (base: Date, days: number, time: { h: number; m: number }): number =>
  new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, time.h, time.m).getTime();

export type When = { at: number } | { error: string };

const HOW =
  'a time such as 14:00, "tomorrow 9:00", "fri 14:30", "17 dec 10:00", "2026-12-17 09:00", or "in 2h"';

/**
 * A moment typed as a time: `14:00` and `2pm` (the next time the clock shows it), `today 18:00`,
 * `tomorrow 9` (9:00 when no minutes), a weekday and a time (the next such day, today when the time
 * is still ahead), a date and a time (`17 dec 10:00`, `dec 17 10:00`, with a year or the next such
 * date), `2026-12-17 09:00` or an ISO time with its zone, and `in 2h`.
 */
export function parseWhen(input: string, now: number): When {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return { error: `no time given: ${HOW}` };
  if (text.startsWith('in ')) {
    const ms = parseDuration(text.slice(3));
    return ms === null ? { error: `not a duration: ${input.trim()}` } : { at: now + ms };
  }
  const base = new Date(now);
  // 2026-12-17 09:00, 2026-12-17T09:00, an ISO time with a zone
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})(?:[ t](\d{1,2}):(\d{2})(?::(\d{2}))?)?(z|[+-]\d{2}:?\d{2})?$/.exec(
      text,
    );
  if (iso) {
    if (iso[7]) {
      const ms = Date.parse(input.trim().replace(' ', 'T'));
      return Number.isFinite(ms) ? { at: ms } : { error: `not understood: ${input.trim()}` };
    }
    if (iso[4] === undefined) return { error: `give a time with the date: ${HOW}` };
    const d = new Date(
      Number(iso[1]),
      Number(iso[2]) - 1,
      Number(iso[3]),
      Number(iso[4]),
      Number(iso[5]),
    );
    if (d.getMonth() !== Number(iso[2]) - 1) return { error: `no such date: ${input.trim()}` };
    return { at: d.getTime() };
  }
  const words = text.split(' ');
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  const lone = clockTime(text);
  if (lone) {
    const today = at(base, 0, lone);
    return { at: today > now ? today : at(base, 1, lone) };
  }
  const time = clockTime(last);
  const head = words.slice(0, -1);
  if (!time) return { error: `not understood: ${input.trim()} (${HOW})` };
  if (head.length === 1 && head[0] === 'today') {
    const today = at(base, 0, time);
    return today > now ? { at: today } : { error: `${input.trim()} has passed` };
  }
  if (head.length === 1 && head[0] === 'tomorrow') return { at: at(base, 1, time) };
  if (head.length === 1 && head[0] !== undefined && weekday(head[0]) >= 0) {
    const ahead = (weekday(head[0]) - base.getDay() + 7) % 7;
    const that = at(base, ahead, time);
    return { at: that > now ? that : at(base, ahead + 7, time) };
  }
  // 17 dec, dec 17, each with a year or not
  const date = /^(?:(\d{1,2}) ([a-z]+)|([a-z]+) (\d{1,2}))(?: (\d{4}))?$/.exec(head.join(' '));
  if (date) {
    const day = Number(date[1] ?? date[4]);
    const mon = month(date[2] ?? date[3] ?? '');
    if (mon < 0) return { error: `not understood: ${input.trim()} (${HOW})` };
    const year = date[5] ? Number(date[5]) : base.getFullYear();
    let d = new Date(year, mon, day, time.h, time.m);
    if (d.getMonth() !== mon) return { error: `no such date: ${input.trim()}` };
    if (!date[5] && d.getTime() <= now) d = new Date(year + 1, mon, day, time.h, time.m);
    return { at: d.getTime() };
  }
  return { error: `not understood: ${input.trim()} (${HOW})` };
}
