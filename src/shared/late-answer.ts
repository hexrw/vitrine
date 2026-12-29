// When an answer comes late (docs/questions.md, "A late answer"): one rule for the server, which
// then sends the session everything it needs to remember, and for the pages, which say so on the
// question before the owner answers. Plain data.
import type { QuestionRecord } from './types.ts';

/** Minutes after which an answer is late, unless answerLateAfterMinutes says otherwise. */
export const LATE_AFTER_MINUTES = 30;

/** What makes an answer late, for the words that say it. */
export interface Late {
  /** How long ago the session asked, in ms. */
  askedMs: number;
  /** How many times its conversation was compacted since. */
  compactions: number;
  /** It was put to sleep since. */
  slept: boolean;
  /** It recorded that it went on without the answer. */
  wentOn: boolean;
}

/**
 * Whether an answer that reaches its session now comes late, and why: the session was compacted or
 * slept since it asked, it recorded that it went on, or it asked longer than `afterMinutes` ago.
 * Null when it comes in time.
 */
export function lateness(
  q: Pick<QuestionRecord, 'createdAt' | 'compactions' | 'wentOn'>,
  now: number,
  { afterMinutes = LATE_AFTER_MINUTES, slept = false } = {},
): Late | null {
  const askedMs = Math.max(0, now - q.createdAt);
  const compactions = q.compactions ?? 0;
  const wentOn = q.wentOn != null;
  const late = compactions > 0 || slept || wentOn || askedMs > afterMinutes * 60_000;
  return late ? { askedMs, compactions, slept, wentOn } : null;
}

/** Whether an open item waits on the owner: a question its session went on without does not. */
export const waitsOnOwner = (r: { kind: string; wentOn?: unknown }): boolean =>
  r.kind !== 'question' || r.wentOn == null;

/** A stretch of time in its two largest units: "45 min", "6 h 12 min", "3 days 4 h". */
export function spanWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 > 0 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const head = `${days} ${days === 1 ? 'day' : 'days'}`;
  return hours % 24 > 0 ? `${head} ${hours % 24} h` : head;
}

/** "once", "twice", "3 times". */
export const timesWords = (n: number): string =>
  n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
