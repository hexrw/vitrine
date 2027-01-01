// How a long-living session goes on by itself (docs/long-living.md, "Going on by itself"): the reasons
// it waits or stops, what it may do with nobody there, and the limits, for the server, the command and
// the page. The decision is src/core/long/keep.ts.
import type { LongMay } from './types.ts';

/** Why it does not go on now, though nothing is wrong. */
export type KeepWhy =
  // nothing is done for it
  | 'gone'
  | 'moving'
  | 'elsewhere'
  | 'paused-all'
  | 'paused'
  | 'stopped'
  | 'working'
  | 'dialog'
  | 'starting'
  | 'asleep'
  | 'goal'
  | 'interrupted'
  | 'wake-up'
  // held back for a while
  | 'clock'
  | 'owner-here'
  | 'draft'
  | 'quiet'
  | 'unwatched'
  | 'unguarded'
  | 'limit'
  | 'compacting'
  | 'background'
  | 'just-ended'
  | 'spacing'
  | 'day-nudges'
  | 'time'
  | 'teammate'
  // the shared gate (src/core/start-gate.ts)
  | 'load'
  | 'plan-share'
  | 'team-paused'
  // nothing to go on with
  | 'nothing-left';

/** Why it stopped: each is told once in the Inbox. */
export type StopWhy =
  | 'owner'
  | 'budget'
  | 'budget-all'
  | 'week'
  | 'no-progress'
  | 'failure'
  | 'login'
  | 'billing'
  | 'model'
  | 'compaction'
  | 'unreachable';

/**
 * Those in which it is about to go on by itself: the computer and the session stay up for it. Each is
 * over by itself; one that may last for ever (a dialog before Claude is up, a goal) is not among them.
 */
export const GOES_ON: readonly KeepWhy[] = [
  'working',
  'clock',
  'compacting',
  'background',
  'just-ended',
  'spacing',
];

export const LONG_MAY: readonly LongMay[] = ['merge', 'deploy', 'force-push', 'delete', 'people'];

export const isLongMay = (value: unknown): value is LongMay =>
  (LONG_MAY as readonly unknown[]).includes(value);

const MINUTE = 60_000;
/** A nudge comes this long after the turn ended, and this long after the one before. */
export const NUDGE_AFTER_MS = 2 * MINUTE;
export const NUDGE_EVERY_MS = 10 * MINUTE;
/** The owner typed or wrote this recently: the session is theirs. */
export const OWNER_HERE_MS = 10 * MINUTE;
/** With work of its own in the background: looked at after this long, this often in a row. */
export const CHECK_IN_AFTER_MS = 50 * MINUTE;
export const CHECK_INS_IN_ROW = 3;
/** After a usage limit reset: Claude Code's own going on comes first. */
export const LIMIT_SLACK_MS = 3 * MINUTE;
/** Prompts that could not be typed, nudges without work, equal replies, failures and compactions that end it. */
export const FAILED_PROMPTS = 2;
export const IDLE_NUDGES = 2;
export const SAME_REPLIES = 3;
export const SAME_FAILURES = 3;
export const FAILED_COMPACTIONS = 3;

/** Steps left at once, how long one is, and the project's own deploy commands. */
export const QUEUE_MAX = 60;
export const STEP_MAX = 240;
export const DEPLOY_MAX = 10;

/** `23:00-07:00` as minutes of the day, or null when it is no such time. */
export function quietHours(text: string | null | undefined): { from: number; to: number } | null {
  const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(text ?? '');
  if (!m) return null;
  const [from, to] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
  return from === to ? null : { from, to };
}

/** Whether this moment is in the quiet hours, in the computer's own time. */
export function isQuiet(text: string | null | undefined, now: number): boolean {
  const hours = quietHours(text);
  if (!hours) return false;
  const d = new Date(now);
  const at = d.getHours() * 60 + d.getMinutes();
  return hours.from < hours.to
    ? at >= hours.from && at < hours.to
    : at >= hours.from || at < hours.to;
}
