// The settings that write times, as the page keeps them: the root sets them as the settings load and
// change, lib/format.ts and lib/days.ts write by them. Apart from those two, which come with the
// pages: a module the first load imports goes into it whole.
import type { TimePrefs } from '@shared/time-format';

let prefs: TimePrefs = {};
/** The settings that write times; the root passes them in as they load and change. */
export function setTimePrefs(next: TimePrefs): void {
  prefs = next;
}

/** The settings that write times now (lib/format-when.ts reads them). */
export const timePrefsNow = (): TimePrefs => prefs;
