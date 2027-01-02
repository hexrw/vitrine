// When a long-living session's look back is due (docs/long-living.md, "Looking back"): one pure rule,
// asked by decideKeep (keep.ts). What one shows and what its answer changes is look.ts.
import {
  DAY_END,
  DAY_LATE_MS,
  LOOK_EVERY_MS,
  LOOKS_PER_DAY,
  lastTimeAt,
} from '../../shared/long-facts.ts';
import type { EventKind } from './keep-store.ts';

/** What makes one due: something that went wrong, the day's end, or nothing left to do. */
export type LookWhy = 'event' | 'day' | 'nothing-left';

/** What is worth no look back of its own; shown with the next one. */
const LATER: readonly EventKind[] = ['idle-nudge', 'needless-question', 'lesson-undone'];

export interface LookFacts {
  /** The kinds of what was recorded since the last one. */
  news: readonly EventKind[];
  /** When the last one was asked for, and how many were today. */
  lastAt: number | null;
  today: number;
  /** The conversation is still in the prompt cache: cold it would cost forty times as much. */
  warm: boolean;
}

export const NO_LOOK: LookFacts = { news: [], lastAt: null, today: 0, warm: false };

/**
 * Whether a look back is due, and why. Nothing recorded means none, whatever the hour. The day's last
 * one is asked for from 22:00 on, also the next morning when the session was at work through the night.
 */
export function lookDue(l: LookFacts, now: number, nothingLeft: boolean): LookWhy | null {
  if (l.news.length === 0 || l.today >= LOOKS_PER_DAY) return null;
  if (l.lastAt !== null && now - l.lastAt < LOOK_EVERY_MS) return null;
  const dayEnd = lastTimeAt(DAY_END, now);
  if (now - dayEnd < DAY_LATE_MS && (l.lastAt ?? 0) < dayEnd) return 'day';
  if (l.news.some((kind) => !LATER.includes(kind))) return 'event';
  return nothingLeft ? 'nothing-left' : null;
}
