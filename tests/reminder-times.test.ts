// Reminders' times (src/shared/repeat.ts) and how a time is written (src/shared/time-format.ts):
// the quick entry's table with a fixed "now", its refusals in words, a repeat's next occurrence
// (daily, weekly, the month's end, across a daylight-saving change in a named zone), the snooze
// choices and the settings' effect on a formatted time.
import { describe, expect, test } from 'bun:test';
import {
  instantOf,
  nextOccurrence,
  parseQuick,
  parseRepeat,
  parseTimePhrase,
  readRepeat,
  repeatWords,
  snoozeUntil,
  wallOf,
} from '../src/shared/repeat.ts';
import { clockText, dateText, whenText } from '../src/shared/time-format.ts';
import { weekStartDay } from '../src/shared/week-start.ts';

const TZ = 'Europe/Prague';
// Wed 16 Dec 2026 12:00 in Prague (CET, UTC+1).
const NOW = Date.UTC(2026, 11, 16, 11, 0);
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  instantOf({ y, m: m - 1, d, h, min }, TZ);
const show = (ms: number) => {
  const w = wallOf(ms, TZ);
  return `${w.y}-${String(w.m + 1).padStart(2, '0')}-${String(w.d).padStart(2, '0')} ${String(w.h).padStart(2, '0')}:${String(w.min).padStart(2, '0')}`;
};

describe('the quick entry', () => {
  // The machine's zone is the test's: parseWhen reads local time, so these compare in it.
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const L = (y: number, m: number, d: number, h: number, min = 0) =>
    new Date(y, m - 1, d, h, min).getTime();
  const now = L(2026, 12, 16, 12, 0); // Wed

  test.each([
    ['tomorrow 9 Review the release notes', 'Review the release notes', L(2026, 12, 17, 9)],
    ['Review the release notes tomorrow 9', 'Review the release notes', L(2026, 12, 17, 9)],
    ['fri 14:00 Release window', 'Release window', L(2026, 12, 18, 14)],
    ['in 2h call back', 'call back', now + 2 * 3_600_000],
    ['call back in 2 h', 'call back', now + 2 * 3_600_000],
    ['in 6 minutes call back', 'call back', now + 6 * 60_000],
    ['call back in 1 hour 30 min', 'call back', now + 90 * 60_000],
    ['Pay the invoice in 2 days', 'Pay the invoice', now + 2 * 86_400_000],
    ['Check the deploy at 17:00', 'Check the deploy', L(2026, 12, 16, 17)],
    ['remind me to check the deploy at 5pm', 'check the deploy', L(2026, 12, 16, 17)],
    ['Lunch at 13', 'Lunch', L(2026, 12, 16, 13)],
    ['17 dec 10:00 Offsite planning', 'Offsite planning', L(2026, 12, 17, 10)],
  ])('%s', (text, title, when) => {
    const q = parseQuick(text, now, local);
    expect(q).toMatchObject({ title, at: when, repeat: null });
  });

  test('a repeat and a time: every weekday 9', () => {
    const q = parseQuick('every weekday 9 Standup notes', now, local);
    expect(q).toMatchObject({
      title: 'Standup notes',
      at: L(2026, 12, 17, 9),
      repeat: { unit: 'week', n: 1, days: [1, 2, 3, 4, 5] },
    });
    // Friday after 9 comes Monday.
    const fri = parseTimePhrase('every weekday 9', L(2026, 12, 18, 10), local);
    expect(fri).toMatchObject({ at: L(2026, 12, 21, 9) });
  });

  test.each([
    ['Fix bug 7', 'no time found in "Fix bug 7"'],
    ['Review the notes', 'no time found'],
    ['tomorrow 9', 'say what to be reminded of, beside tomorrow 9'],
    ['', 'say what and when'],
    ['remind me', 'say what and when'],
  ])('refuses %p in words', (text, words) => {
    const q = parseQuick(text, now, local);
    expect('error' in q && q.error).toContain(words);
  });

  test('a time that has passed today is refused, not moved', () => {
    const q = parseQuick('today 9:00 Standup', now, local);
    expect('error' in q && q.error).toContain('has passed');
  });
});

describe('repeats', () => {
  test.each([
    ['daily', { unit: 'day', n: 1 }],
    ['weekdays', { unit: 'week', n: 1, days: [1, 2, 3, 4, 5] }],
    ['every mon,thu', { unit: 'week', n: 1, days: [1, 4] }],
    ['every 2 weeks', { unit: 'week', n: 2 }],
    ['every 3 days', { unit: 'day', n: 3 }],
    ['monthly', { unit: 'month', n: 1 }],
  ])('%s', (text, repeat) => {
    expect(parseRepeat(text)).toEqual({ repeat } as never);
  });

  test('what is no repeat is refused, naming the forms', () => {
    const r = parseRepeat('every blue moon');
    expect('error' in r && r.error).toContain('not a repeat: every blue moon (every day');
  });

  test('words and the stored form', () => {
    expect(repeatWords({ unit: 'week', n: 1, days: [1, 2, 3, 4, 5] })).toBe('every weekday');
    expect(repeatWords({ unit: 'week', n: 1, days: [4, 1] })).toBe('every Mon and Thu');
    expect(repeatWords({ unit: 'day', n: 3 })).toBe('every 3 days');
    expect(readRepeat('{"unit":"month","n":1}')).toEqual({ unit: 'month', n: 1 });
    expect(readRepeat('{"unit":"fortnight","n":1}')).toBeNull();
    expect(readRepeat('not json')).toBeNull();
  });

  test('daily keeps its wall-clock time across the spring-forward change', () => {
    // Prague moves to summer time on Sun 28 Mar 2027 at 02:00.
    const first = at(2027, 3, 26, 9);
    const a = nextOccurrence({ unit: 'day', n: 1 }, first, first, TZ) as number;
    const b = nextOccurrence({ unit: 'day', n: 1 }, first, a, TZ) as number;
    const c = nextOccurrence({ unit: 'day', n: 1 }, first, b, TZ) as number;
    expect([show(a), show(b), show(c)]).toEqual([
      '2027-03-27 09:00',
      '2027-03-28 09:00',
      '2027-03-29 09:00',
    ]);
    // 09:00 is 08:00 UTC in winter and 07:00 UTC in summer: 23 hours apart over the change.
    expect(b - a).toBe(23 * 3_600_000);
    expect(new Date(c).getUTCHours()).toBe(7);
  });

  test('a time the change skips becomes the first valid time after it', () => {
    expect(show(at(2027, 3, 28, 2, 30))).toBe('2027-03-28 03:30');
  });

  test('weekly on chosen days, every 2 weeks', () => {
    const first = at(2026, 12, 14, 10); // Mon
    const days = { unit: 'week' as const, n: 1, days: [1, 4] };
    expect(show(nextOccurrence(days, first, first, TZ) as number)).toBe('2026-12-17 10:00');
    const two = { unit: 'week' as const, n: 2 };
    expect(show(nextOccurrence(two, first, first, TZ) as number)).toBe('2026-12-28 10:00');
  });

  test('monthly on the 31st: the month’s end, then the 31st again', () => {
    const first = at(2027, 1, 31, 9);
    const rule = { unit: 'month' as const, n: 1 };
    const feb = nextOccurrence(rule, first, first, TZ) as number;
    const mar = nextOccurrence(rule, first, feb, TZ) as number;
    const apr = nextOccurrence(rule, first, mar, TZ) as number;
    expect([show(feb), show(mar), show(apr)]).toEqual([
      '2027-02-28 09:00',
      '2027-03-31 09:00',
      '2027-04-30 09:00',
    ]);
  });

  test('yearly on 29 Feb comes on 28 Feb in other years', () => {
    const first = at(2028, 2, 29, 8);
    expect(show(nextOccurrence({ unit: 'year', n: 1 }, first, first, TZ) as number)).toBe(
      '2029-02-28 08:00',
    );
  });
});

describe('snoozing', () => {
  test('10 minutes, an hour, this evening, tomorrow morning', () => {
    expect(snoozeUntil('10m', NOW, TZ)).toBe(NOW + 10 * 60_000);
    expect(snoozeUntil('1h', NOW, TZ)).toBe(NOW + 3_600_000);
    expect(show(snoozeUntil('evening', NOW, TZ) as number)).toBe('2026-12-16 18:00');
    expect(show(snoozeUntil('morning', NOW, TZ) as number)).toBe('2026-12-17 09:00');
  });

  test('this evening is not offered once it is less than 10 minutes away', () => {
    expect(snoozeUntil('evening', at(2026, 12, 16, 17, 55), TZ)).toBeNull();
    expect(snoozeUntil('evening', at(2026, 12, 16, 20), TZ)).toBeNull();
  });

  test('Monday is the next one, never today, at 09:00 across a clock change', () => {
    const monday = (now: number) => show(snoozeUntil('monday', now, TZ) as number);
    expect(monday(NOW)).toBe('2026-12-21 09:00');
    expect(monday(at(2026, 12, 21, 7))).toBe('2026-12-28 09:00');
    expect(monday(at(2026, 12, 27, 23, 59))).toBe('2026-12-28 09:00');
    expect(monday(at(2027, 3, 26, 12))).toBe('2027-03-29 09:00');
  });
});

describe('the settings’ effect on a formatted time', () => {
  const ms = new Date(2026, 11, 17, 9, 5).getTime();
  const now = new Date(2026, 11, 16, 12).getTime();

  test('the clock: 24 hour, 12 hour, automatic by the language', () => {
    expect(clockText(ms, { timeFormat: '24h' }, 'en-US')).toBe('09:05');
    expect(clockText(ms, { timeFormat: '12h' }, 'en-GB')).toBe('9:05 AM');
    expect(clockText(ms, { timeFormat: 'auto' })).toBe('09:05');
    expect(clockText(ms, { timeFormat: 'auto' }, 'en-US')).toMatch(/^9:05\sAM$/);
  });

  test('the date: each format, the year only when not this year', () => {
    expect(dateText(ms, { dateFormat: 'd MMM yyyy' }, { now })).toBe('17 Dec');
    expect(dateText(ms, { dateFormat: 'MMM d, yyyy' }, { now, year: 'always' })).toBe(
      'Dec 17, 2026',
    );
    expect(dateText(ms, { dateFormat: 'yyyy-MM-dd' }, { now })).toBe('2026-12-17');
    expect(whenText(ms, { dateFormat: 'd MMM yyyy', timeFormat: '24h' }, now)).toBe(
      'Thu 17 Dec 09:05',
    );
  });

  test('the week’s first day', () => {
    expect(weekStartDay({ weekStart: 'sunday' }, 'de-DE')).toBe(0);
    expect(weekStartDay({ weekStart: 'monday' }, 'en-US')).toBe(1);
    expect(weekStartDay({ weekStart: 'auto' })).toBe(1);
    expect(weekStartDay({ weekStart: 'auto' }, 'en-US')).toBe(0);
  });
});
