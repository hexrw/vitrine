// The names of calendar days, by the date format setting through the one formatter
// (src/shared/time-format.ts); the days themselves (YYYY-MM-DD) are in iso-day.ts.
import { dateText } from '@shared/time-format';
import { language, timePrefsNow } from './format';
import { addDays, parseDay } from './iso-day';

export { addDays, isoDay } from './iso-day';

/** "Today", "Yesterday", "Monday 30 November", with the year when it is not this one. */
export function dayTitle(day: string, today: string, locale?: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  const d = parseDay(day);
  const prefs = timePrefsNow();
  const thisYear = day.slice(0, 4) === today.slice(0, 4);
  // Automatic writes the language's words and the year after them; a set format writes its own year.
  const auto = (prefs.dateFormat ?? 'auto') === 'auto';
  const year = thisYear || auto ? 'never' : 'always';
  const words = dateText(
    d.getTime(),
    prefs,
    { weekday: true, long: true, year },
    locale ?? language(),
  );
  return thisYear || !auto ? words : `${words} ${d.getFullYear()}`;
}

/** "16 Nov": a day in a short list. */
export function shortDay(day: string, locale?: string): string {
  return dateText(parseDay(day).getTime(), timePrefsNow(), { year: 'never' }, locale ?? language());
}

/** The week before the oldest day on screen. */
export function olderRange(oldest: string): { from: string; to: string } {
  return { from: addDays(oldest, -7), to: addDays(oldest, -1) };
}

/**
 * How many weeks to load before today and yesterday (each older range is a week) so that
 * `day` is among the days shown; 0 when it already is.
 */
export function weeksToReach(day: string, today: string): number {
  const yesterday = parseDay(addDays(today, -1)).getTime();
  const behind = Math.round((yesterday - parseDay(day).getTime()) / 86_400_000);
  return behind > 0 ? Math.ceil(behind / 7) : 0;
}
