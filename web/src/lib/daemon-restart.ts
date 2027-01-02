// The Settings page's words on restarting the session daemon once nothing works (docs/sessions.md,
// "Restarting the daemon when nothing works"): the line that says how it stands now, and how long a
// restart may wait. Plain functions, no DOM; what it waits for is src/shared/daemon-restart.ts.
import { endLine, pendingLine } from '@shared/daemon-restart';
import type { DaemonRestartResponse } from '@shared/types';
import { language, timePrefsNow } from './format';
import { SESSION_DAEMON as W } from './glossary-daemon';

const HOUR = 3_600_000;

/** The longest a restart may wait, as the page offers it; the command takes any time. */
export const WAIT_CHOICES = [
  { value: '12', label: W.within.hours(12) },
  { value: '24', label: W.within.hours(24) },
  { value: '72', label: W.within.days(3) },
  { value: '168', label: W.within.days(7) },
] as const;
export type WaitChoice = (typeof WAIT_CHOICES)[number]['value'];
export const WAIT_DEFAULT: WaitChoice = '24';
export const waitMs = (choice: WaitChoice): number => Number(choice) * HOUR;

/** How it stands: what a restart waits for, else which version runs and how the last one went. */
export function daemonLine(
  r: DaemonRestartResponse | undefined,
  failed: boolean,
  now = Date.now(),
  locale = language(),
): string {
  if (!r) return failed ? W.failed : W.reading;
  const prefs = timePrefsNow();
  if (r.state === 'restarting') return W.restarting;
  if (r.request) return `${pendingLine({ ...r, request: r.request }, now, prefs, locale)}.`;
  const runs = !r.daemon ? W.none : r.daemon.older ? W.older : W.current;
  return r.last ? `${runs} ${endLine(r.last, now, prefs, locale)}` : runs;
}
