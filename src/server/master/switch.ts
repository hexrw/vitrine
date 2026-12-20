// The stop switch (docs/master.md, "Acting on events"): Master acts off at once, and back on to
// what it was before. One function for the Master page's header, the palette and `vitrine master`
// (src/cli/master.ts); it works on the store, with or without the server running. The server's own
// Off (Master.off) also stops the answer being written, and its events tick stops one when Off
// came another way (the command, Settings).
import { and, desc, eq, gte, notInArray } from 'drizzle-orm';
import { type Db, newId } from '../../core/db.ts';
import * as t from '../../core/schema.ts';
import { getSettings, setSettings } from '../../core/settings.ts';
import type { MasterActs } from '../../shared/types.ts';
import { staleOpenCards } from './store.ts';

export const OFF_WHY = 'the master was switched off';
/** The caps' defaults (masterEventsPerHour, masterEventsPerDay); here so the command loads little. */
export const EVENTS_PER_HOUR = 6;
export const EVENTS_PER_DAY = 40;

/** Master acts now. */
export function actsOf(db: Db): MasterActs {
  const value = getSettings(db).masterActs;
  return value === 'off' || value === 'events' ? value : 'spoken';
}

/** What Master acts was before the last Off, for On to bring back; When spoken to when unknown. */
export function actsBeforeOff(db: Db): Exclude<MasterActs, 'off'> {
  const row = db
    .select({ signature: t.masterEvents.signature })
    .from(t.masterEvents)
    .where(eq(t.masterEvents.kind, 'switch'))
    .orderBy(desc(t.masterEvents.at))
    .limit(1)
    .get();
  return row?.signature === 'events' ? 'events' : 'spoken';
}

export interface Switched {
  /** Master acts now. */
  acts: MasterActs;
  /** What it was before. */
  was: MasterActs;
  /** Open cards that went stale. */
  staled: number;
}

/**
 * Off: Master acts off, what it was kept for On, open cards stale (again, harmlessly, when it was
 * off already). On: back to what it was before Off; nothing changes when it is on.
 */
export function switchActs(db: Db, on: boolean, now: number): Switched {
  const was = actsOf(db);
  if (!on) {
    if (was !== 'off') {
      db.insert(t.masterEvents)
        .values({
          id: newId(),
          hostedId: '',
          kind: 'switch',
          signature: was,
          messageId: null,
          at: now,
        })
        .run();
      setSettings(db, { masterActs: 'off' });
    }
    return { acts: 'off', was, staled: staleOpenCards(db, OFF_WHY, now) };
  }
  if (was !== 'off') return { acts: was, was, staled: 0 };
  const acts = actsBeforeOff(db);
  setSettings(db, { masterActs: acts });
  return { acts, was, staled: 0 };
}

/** Entries the master posted on events since `since` (the caps count them; not check-ins). */
export function eventsSince(db: Db, since: number): number {
  return db
    .select({ id: t.masterEvents.id })
    .from(t.masterEvents)
    .where(
      and(notInArray(t.masterEvents.kind, ['switch', 'checkin']), gte(t.masterEvents.at, since)),
    )
    .all().length;
}
