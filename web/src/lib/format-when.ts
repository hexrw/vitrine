// Dates with their weekday and the week's first day, by the settings (lib/format.ts holds them):
// for the agenda and the Remind me dialog, which load on demand, so the board's first load does not
// carry them.
import { dateText, whenText } from '@shared/time-format';
import { weekStartDay } from '@shared/week-start';
import { language, timePrefsNow } from './format';

/** A date and time with its weekday: "Thu 17 Dec 09:00". */
export function whenLabel(ms: number, now: number, locale?: string): string {
  return whenText(ms, timePrefsNow(), now, locale ?? language());
}

/** A date with its weekday: "Thu 17 Dec". */
export function dayLabel(ms: number, now: number, locale?: string): string {
  return dateText(ms, timePrefsNow(), { weekday: true, now }, locale ?? language());
}

/** The week's first day by the setting, 0 Sunday or 1 Monday. */
export const weekStart = (locale?: string): 0 | 1 =>
  weekStartDay(timePrefsNow(), locale ?? language());
