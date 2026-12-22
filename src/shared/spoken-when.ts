// Common spoken forms of a routine's schedule read into the shared grammar's words (repeat.ts,
// when.ts), so the New routine form reads them itself and no model is asked: "weekdays at half past
// eight" is "every weekday 8:30", "next tuesday at noon" is "tue 12:00". A small step before the
// grammar, which it leaves as it is: only a whole phrase of the words below is read, and anything
// else is null, the words then read as typed (tests/routine-when.test.ts, "spoken forms"). A time
// with no am or pm is read as the grammar reads a bare hour ("half past eight" is 8:30). Plain data.
import { EVENING_HOUR, MORNING_HOUR } from './repeat.ts';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// biome-ignore format: a list
const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve',
];
type Unit = 'day' | 'week' | 'month' | 'year';
// biome-ignore format: a table
const UNITS: Record<string, Unit> = {
  day: 'day', days: 'day', week: 'week', weeks: 'week',
  month: 'month', months: 'month', year: 'year', years: 'year',
};
/** One word that is a whole repeat. */
// biome-ignore format: a table
const ONE_WORD: Record<string, Rule> = {
  daily: { every: 'day', n: 1 }, weekdays: { every: 'weekday', n: 1 },
  weekly: { every: 'week', n: 1 }, fortnightly: { every: 'week', n: 2 },
  monthly: { every: 'month', n: 1 }, yearly: { every: 'year', n: 1 },
  annually: { every: 'year', n: 1 }, weekends: { days: [0, 6] },
};
/** What follows an hour to say which half of the day it is in. */
const PERIODS: [string[], 'am' | 'pm'][] = [
  [['am'], 'am'],
  [['pm'], 'pm'],
  [['in', 'the', 'morning'], 'am'],
  [['in', 'the', 'afternoon'], 'pm'],
  [['in', 'the', 'evening'], 'pm'],
  [['at', 'night'], 'pm'],
];
/** A word or words that are a whole time. */
const WHOLE_TIMES: [string[], number][] = [
  [['noon'], 12],
  [['midday'], 12],
  [['midnight'], 0],
  [['in', 'the', 'morning'], MORNING_HOUR],
  [['morning'], MORNING_HOUR],
  [['in', 'the', 'evening'], EVENING_HOUR],
  [['evening'], EVENING_HOUR],
];

type Rule = { every: Unit | 'weekday'; n: number } | { days: number[] };
interface Clock {
  h: number;
  m: number;
  next: number;
}

/** Whether `words` stand in `tokens` from `i`. */
const wordsAt = (tokens: readonly string[], i: number, words: readonly string[]): boolean =>
  words.every((w, k) => tokens[i + k] === w);

/** A weekday's index (0 Sunday), 3 letters at least or the whole name, and whether it is plural. */
function weekdayOf(word: string): { day: number; plural: boolean } | null {
  for (const [day, name] of DAYS.entries()) {
    if (word === `${name}s`) return { day, plural: true };
    if (word.length >= 3 && name.startsWith(word)) return { day, plural: false };
  }
  return null;
}

/** A count: 1 or 2 digits, or one to twelve in words. */
function countOf(word: string | undefined): number | null {
  if (word === undefined) return null;
  if (/^\d{1,2}$/.test(word)) return Number(word);
  const n = NUMBER_WORDS.indexOf(word);
  return n > 0 ? n : null;
}

/**
 * A time from `i`: noon, midday, midnight, morning, evening; an hour (9, 9:30, nine) with am or pm,
 * "in the morning", "in the afternoon", "in the evening" or "at night", or none; "half past", "a
 * quarter past" or "a quarter to" an hour.
 */
function timeAt(tokens: readonly string[], i: number): Clock | null {
  for (const [words, h] of WHOLE_TIMES)
    if (wordsAt(tokens, i, words)) return { h, m: 0, next: i + words.length };
  let j = i;
  let shift: number | null = null;
  if (wordsAt(tokens, j, ['half', 'past'])) {
    shift = 30;
    j += 2;
  } else {
    if (wordsAt(tokens, j, ['a', 'quarter'])) j++;
    if (wordsAt(tokens, j, ['quarter', 'past'])) shift = 15;
    else if (wordsAt(tokens, j, ['quarter', 'to'])) shift = -15;
    else if (j !== i) return null;
    if (shift !== null) j += 2;
  }
  const word = tokens[j] ?? '';
  const clock = /^(\d{1,2})(?::(\d{2}))?$/.exec(word);
  const said = clock ? Number(clock[1]) : NUMBER_WORDS.indexOf(word);
  if (!clock && said < 1) return null;
  let h = said;
  let m = clock?.[2] === undefined ? 0 : Number(clock[2]);
  if (m > 59 || (shift !== null && clock?.[2] !== undefined)) return null;
  j++;
  if (tokens[j] === "o'clock" || tokens[j] === 'oclock') {
    if (m !== 0 || shift !== null) return null;
    j++;
  }
  const period = PERIODS.find(([words]) => wordsAt(tokens, j, words));
  if (period) {
    if (h < 1 || h > 12) return null;
    h = period[1] === 'am' ? h % 12 : (h % 12) + 12;
    j += period[0].length;
  } else if (h > 23) return null;
  if (shift === 30 || shift === 15) m = shift;
  if (shift === -15) {
    // "A quarter to one" with no am or pm: 0:45 or 12:45, a guess either way.
    if ((!period && said === 1) || h === 0) return null;
    h -= 1;
    m = 45;
  }
  return { h, m, next: j };
}

/** Weekdays from `i`, joined by commas, "and" or "&": "monday, wednesday and friday", "mondays". */
function daysAt(
  tokens: readonly string[],
  i: number,
  plural: boolean,
): { days: number[]; next: number } | null {
  const first = weekdayOf(tokens[i] ?? '');
  if (!first || (plural && !first.plural)) return null;
  const days = [first.day];
  let j = i + 1;
  let day: { day: number } | null = first;
  while (day) {
    let k = j;
    while (tokens[k] === ',' || tokens[k] === 'and' || tokens[k] === '&') k++;
    day = k > j ? weekdayOf(tokens[k] ?? '') : null;
    if (day) {
      days.push(day.day);
      j = k + 1;
    }
  }
  return { days: [...new Set(days)].sort(), next: j };
}

/**
 * A repeat from `i`: daily, weekdays, weekly, fortnightly, monthly, yearly, annually, weekends; every
 * or each day, weekday, week, month, year or weekend; every other one; every 3 days; once a day,
 * week, month or year; every or each Monday (and Thursday); Mondays (and Thursdays).
 */
function repeatAt(tokens: readonly string[], i: number): { rule: Rule; next: number } | null {
  const t = tokens[i] ?? '';
  const one = ONE_WORD[t];
  if (one) return { rule: one, next: i + 1 };
  const unit = (k: number, plural?: boolean): Unit | null => {
    const word = tokens[k] ?? '';
    const u = UNITS[word];
    if (!u || (plural === false && word !== u)) return null;
    return u;
  };
  if (t === 'every' || t === 'each') {
    const u = tokens[i + 1];
    if (u === 'weekday') return { rule: { every: 'weekday', n: 1 }, next: i + 2 };
    if (u === 'weekend') return { rule: { days: [0, 6] }, next: i + 2 };
    const single = unit(i + 1, false);
    if (single) return { rule: { every: single, n: 1 }, next: i + 2 };
    const other = u === 'other' ? unit(i + 2, false) : null;
    if (other) return { rule: { every: other, n: 2 }, next: i + 3 };
    const n = countOf(u);
    const counted = n === null ? null : unit(i + 2);
    if (n !== null && counted) return { rule: { every: counted, n }, next: i + 3 };
    const list = daysAt(tokens, i + 1, false);
    return list ? { rule: { days: list.days }, next: list.next } : null;
  }
  if (t === 'once' && tokens[i + 1] === 'a') {
    const single = unit(i + 2, false);
    return single ? { rule: { every: single, n: 1 }, next: i + 3 } : null;
  }
  const list = daysAt(tokens, i, true);
  return list ? { rule: { days: list.days }, next: list.next } : null;
}

/** One day from `i`: today, tomorrow, or a weekday with "next" or "this" or neither. */
function dayAt(
  tokens: readonly string[],
  i: number,
): { word: string; day?: number; next: number } | null {
  const t = tokens[i] ?? '';
  if (t === 'today' || t === 'tomorrow') return { word: t, next: i + 1 };
  const j = t === 'next' || t === 'this' ? i + 1 : i;
  const day = weekdayOf(tokens[j] ?? '');
  if (!day || day.plural) return null;
  return { word: SHORT[day.day] ?? '', day: day.day, next: j + 1 };
}

const plainWeek = (r: Rule): boolean => 'every' in r && r.every === 'week' && r.n === 1;

function ruleWords(r: Rule): string {
  if ('days' in r) return `every ${r.days.map((d) => SHORT[d]).join(',')}`;
  return r.n > 1 ? `every ${r.n} ${r.every}s` : `every ${r.every}`;
}

/**
 * The typed words in the grammar's own ("every weekday 8:30", "tue 12:00", "17:00"), or null when
 * they are not wholly a repeat, a day and a time of the forms above, in any order, or give no time.
 */
export function spokenWhen(text: string): string | null {
  const tokens = text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\b([ap])\.m\.?/g, '$1m')
    .replace(/[.!]+$/, '')
    .replace(/(\d)(am|pm)\b/g, '$1 $2')
    .replace(/[,&]/g, ' $& ')
    .trim()
    .split(/\s+/);
  let rule: Rule | null = null;
  let day: { word: string; day?: number } | null = null;
  let time: Clock | null = null;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === ',' || ((t === 'at' || t === 'on') && i + 1 < tokens.length)) {
      i++;
      continue;
    }
    // Typed: `time` and `day` narrow on what these give, a loop TypeScript cannot infer.
    const clock: Clock | null = time ? null : timeAt(tokens, i);
    if (clock) {
      time = clock;
      i = clock.next;
      continue;
    }
    const repeat = repeatAt(tokens, i);
    if (repeat) {
      if (!rule) rule = repeat.rule;
      else if (plainWeek(rule) && 'days' in repeat.rule) rule = repeat.rule;
      else if (!(plainWeek(repeat.rule) && 'days' in rule)) return null;
      i = repeat.next;
      continue;
    }
    const one: ReturnType<typeof dayAt> = day ? null : dayAt(tokens, i);
    if (!one) return null;
    day = one;
    i = one.next;
  }
  if (!time) return null;
  if (rule && day) {
    // "Every week on Monday" is every Monday; any other repeat with one day is not a schedule.
    if (!plainWeek(rule) || day.day === undefined) return null;
    rule = { days: [day.day] };
  }
  const clock = `${time.h}:${String(time.m).padStart(2, '0')}`;
  if (rule) return `${ruleWords(rule)} ${clock}`;
  return day ? `${day.word} ${clock}` : clock;
}
