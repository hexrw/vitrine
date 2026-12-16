// The week's first day by the setting `weekStart` (Settings, Scheduling), apart from the time
// formatter so the board's first load does not carry it.
import type { TimePrefs } from './time-format.ts';

/**
 * The week's first day, 0 Sunday or 1 Monday: the setting, else the language's (Intl's week info
 * where the engine has it; Sunday for US English), else Monday.
 */
export function weekStartDay(prefs: TimePrefs, locale?: string): 0 | 1 {
  if (prefs.weekStart === 'monday') return 1;
  if (prefs.weekStart === 'sunday') return 0;
  if (!locale) return 1;
  try {
    const info =
      (
        new Intl.Locale(locale) as Intl.Locale & {
          weekInfo?: { firstDay: number };
          getWeekInfo?: () => { firstDay: number };
        }
      ).getWeekInfo?.() ??
      (new Intl.Locale(locale) as Intl.Locale & { weekInfo?: { firstDay: number } }).weekInfo;
    if (info) return info.firstDay === 7 ? 0 : 1;
  } catch {
    // an unknown language: the default below
  }
  return /^en-US$/i.test(locale) ? 0 : 1;
}
