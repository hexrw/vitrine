// The rows' short "ago", the day headings and the calendar's month and weekday names write their
// dates through the one formatter (src/shared/time-format.ts): what they wrote by themselves under
// the automatic settings, and what the date format says under the others.
import { afterEach, describe, expect, test } from 'bun:test';
import { monthText, rangeText, weekdayText } from '@shared/time-format';
import { periodTitle, weekdayNames } from './calendar';
import { dayTitle, shortDay } from './days';
import { setTimePrefs } from './format';
import { shortAgo } from './terminal-list';

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const now = at(2026, 12, 17);
const today = '2026-12-17';
/** Old enough for a row's corner to show the date. */
const sept = at(2026, 9, 15);
const nov30 = at(2026, 11, 30);
const lastYear = at(2025, 11, 30);

const short = (ms: number, locale?: string) =>
  new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
const long = (ms: number, locale?: string) =>
  new Date(ms).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
/** 5 Jan 2026 is a Monday. */
const monday = (i: number) => new Date(2026, 0, 5 + i);

afterEach(() => setTimePrefs({}));

describe('under the automatic settings each writes what it wrote by itself', () => {
  test.each([['en-GB'], ['en-US'], ['de-DE'], [undefined]])('%s', (locale) => {
    setTimePrefs({ timeFormat: 'auto', dateFormat: 'auto', weekStart: 'auto' });
    expect(shortAgo(sept, now, locale)).toBe(short(sept, locale));
    expect(shortAgo(now - 4 * 60_000, now, locale)).toBe('4m');
    expect(dayTitle('2026-11-30', today, locale)).toBe(long(nov30, locale));
    expect(dayTitle('2025-11-30', today, locale)).toBe(`${long(lastYear, locale)} 2025`);
    expect(shortDay('2026-11-30', locale)).toBe(short(nov30, locale));
    const auto = { dateFormat: 'auto' } as const;
    const lang = locale ?? Intl.DateTimeFormat().resolvedOptions().locale;
    expect(weekdayNames(1, auto, lang)).toEqual(
      Array.from({ length: 7 }, (_, i) => monday(i).toLocaleDateString(lang, { weekday: 'short' })),
    );
    expect(periodTitle('month', now, auto, 1, false, lang)).toBe(
      new Date(now).toLocaleDateString(lang, { month: 'long', year: 'numeric' }),
    );
  });
});

describe('the other settings change them', () => {
  test('year-month-day', () => {
    setTimePrefs({ dateFormat: 'yyyy-MM-dd' });
    expect(shortAgo(sept, now, 'en-US')).toBe('2026-09-15');
    expect(dayTitle('2026-11-30', today, 'en-US')).toBe('Monday 2026-11-30');
    expect(dayTitle('2025-11-30', today, 'en-US')).toBe('Sunday 2025-11-30');
    expect(shortDay('2026-11-30', 'en-US')).toBe('2026-11-30');
    const iso = { dateFormat: 'yyyy-MM-dd' } as const;
    expect(periodTitle('month', now, iso, 1, false, 'de-DE')).toBe('2026-12');
    expect(weekdayNames(0, iso, 'de-DE')).toEqual([
      'Sun',
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
    ]);
  });

  test('the month first or the day first', () => {
    setTimePrefs({ dateFormat: 'MMM d, yyyy' });
    expect(shortAgo(sept, now, 'en-GB')).toBe('Sep 15');
    expect(dayTitle('2026-11-30', today, 'en-GB')).toBe('Monday, November 30');
    expect(dayTitle('2025-11-30', today, 'en-GB')).toBe('Sunday, November 30, 2025');
    setTimePrefs({ dateFormat: 'd MMM yyyy' });
    expect(shortAgo(sept, now, 'en-US')).toBe('15 Sep');
    expect(dayTitle('2025-11-30', today, 'en-US')).toBe('Sunday 30 November 2025');
    expect(shortDay('2026-11-30', 'en-US')).toBe('30 Nov');
  });

  test('24-hour leaves them alone: none of them shows a clock time', () => {
    setTimePrefs({ timeFormat: '24h' });
    expect(shortAgo(sept, now, 'en-US')).toBe(short(sept, 'en-US'));
    expect(dayTitle('2026-11-30', today, 'en-US')).toBe(long(nov30, 'en-US'));
  });
});

test('the calendar takes its names from the shared formatter', () => {
  expect(monthText(now, {}, 'de-DE')).toBe(
    new Date(now).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }),
  );
  expect(monthText(now, {})).toBe('December 2026');
  expect(monthText(now, { dateFormat: 'yyyy-MM-dd' }, 'de-DE')).toBe('2026-12');
  expect(weekdayText(1, {}, 'de-DE')).toBe(
    monday(0).toLocaleDateString('de-DE', { weekday: 'short' }),
  );
  expect(weekdayText(1, { dateFormat: 'd MMM yyyy' }, 'de-DE')).toBe('Mon');
  expect(rangeText(at(2026, 12, 14), at(2026, 12, 20), { dateFormat: 'MMM d, yyyy' })).toBe(
    'Dec 14–20, 2026',
  );
  expect(rangeText(at(2026, 12, 14), at(2026, 12, 20), { dateFormat: 'yyyy-MM-dd' })).toBe(
    '2026-12-14 – 2026-12-20',
  );
});
