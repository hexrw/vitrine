// How a long-living session goes on by itself, as its page, its card and the command show it
// (docs/long-living.md): how it stands and why, its steps, what it used today, and its bounds.

import { readStartOptions } from '../../shared/start-options.ts';
import type { LongKeeping, LongMark } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import { getHosted, hostedIdsOf } from '../hosted.ts';
import { getSettings } from '../settings.ts';
import {
  eventsOf,
  hasOpenRun,
  longLimits,
  longMemories,
  optionsOf,
  ownSpend,
  wordOf,
} from './keep-store.ts';
import type { MemoryRow } from './memory.ts';
import { closedItems, openItems } from './queue.ts';
import { asksNothing } from './stop-words.ts';

const startOfDay = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The hosted records of a memory's session. */
const hostedOf = (db: Db, memory: MemoryRow): string[] =>
  memory.sessionId ? hostedIdsOf(db, memory.sessionId) : memory.hostedId ? [memory.hostedId] : [];

export function keepingOf(
  db: Db,
  memory: MemoryRow,
  {
    spend,
    guarded,
    now = Date.now(),
  }: {
    /** A session's whole spend now, at list price. */
    spend: (sessionId: string) => number;
    guarded: boolean;
    now?: number;
  },
): LongKeeping {
  const limits = longLimits(getSettings(db));
  const options = optionsOf(memory);
  const today = startOfDay(now);
  const hosted = hostedOf(db, memory);
  const running = memory.sessionId !== null && hasOpenRun(db, hosted);
  const total = running && memory.sessionId ? spend(memory.sessionId) : null;
  const starts = hosted.map((id) => getHosted(db, id)?.startOptions).filter((o) => o != null);
  const needs =
    memory.stoppedWhy === 'unwatched' || starts.some((o) => asksNothing(null, readStartOptions(o)));
  return {
    state: wordOf(memory),
    why: memory.stoppedWhy,
    since: memory.stoppedAt,
    pausedAll: limits.pausedAll,
    next: openItems(db, memory, now),
    closed: closedItems(db, memory),
    today: {
      nudges: eventsOf(db, memory.id, ['nudge'], { since: today, last: 1000 }).length,
      nudgesMax: limits.nudgesPerDay,
      spentUsd: ownSpend(db, hosted, today, total),
      dayUsd: options.dayUsd ?? limits.dayUsd,
    },
    bounds: options,
    needsTick: needs && !options.unwatched,
    guarded,
  };
}

/** The mark of each hosted record whose session is long-living, for the lists. */
export function longMarks(db: Db, now = Date.now()): Map<string, LongMark> {
  const marks = new Map<string, LongMark>();
  for (const memory of longMemories(db)) {
    const next = openItems(db, memory, now).find((i) => i.held === null)?.text ?? null;
    const mark: LongMark = {
      mode: 'long',
      state: wordOf(memory),
      why: memory.stoppedWhy,
      next,
    };
    for (const id of hostedOf(db, memory)) marks.set(id, mark);
  }
  return marks;
}
