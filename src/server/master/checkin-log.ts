// The record of the master's check-ins (docs/master.md, "Check-ins"): one master_events row per
// check-in decided (kind `checkin`, no session), its signature the decision as JSON: the slot it
// was for, who started it, the outcome, the hold and why, and the facts' hash. The scheduler's
// tick reads the newest slot decided and the last one sent; the page and `vitrine master status`
// read the last one. Light on purpose: the command loads it.
import { and, desc, eq } from 'drizzle-orm';
import { type Db, newId } from '../../core/db.ts';
import * as t from '../../core/schema.ts';
import { getSettings } from '../../core/settings.ts';
import { checkInTimes, nextSlot } from '../../shared/check-ins.ts';
import type {
  MasterCheckIn,
  MasterCheckInHold,
  MasterCheckInOutcome,
  MasterCheckIns,
} from '../../shared/types.ts';

export const CHECKIN_KIND = 'checkin';
/** The rows read back to find the last of a kind: a day holds at most a handful. */
const ROWS_READ = 60;

/** Why a check-in was held, in the words the page and the command show. */
export const HOLD_WHY: Record<MasterCheckInHold, string> = {
  'master-off': 'The master is off (Settings, Master).',
  'acts-off': 'Master acts is off.',
  answering: 'The master was writing an answer.',
  budget: 'The master’s daily limit is used up (Settings, Master, Master daily limit).',
  limit: 'Your Claude plan’s limit is near, or was in the last 2 hours.',
  recent: 'A check-in went out less than 30 minutes before.',
};

const OUTCOMES: readonly MasterCheckInOutcome[] = ['sent', 'nothing', 'held', 'stopped', 'failed'];
const HOLDS = Object.keys(HOLD_WHY) as MasterCheckInHold[];

/** A check-in as stored, with the facts' hash. */
export interface CheckInRow extends MasterCheckIn {
  id: string;
  hash: string | null;
}

/** Whether check-ins are on (masterCheckIns). */
export function checkInsOn(db: Db): boolean {
  return getSettings(db).masterCheckIns === true;
}

function parse(row: { id: string; signature: string; messageId: string | null; at: number }) {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(row.signature) as Record<string, unknown>;
  } catch {
    return null;
  }
  const outcome = OUTCOMES.find((o) => o === v.outcome);
  const slot = v.slot;
  if (!outcome || typeof slot !== 'number') return null;
  const out: CheckInRow = {
    id: row.id,
    slot,
    at: row.at,
    by: v.by === 'owner' ? 'owner' : 'schedule',
    outcome,
    hold: HOLDS.find((h) => h === v.hold) ?? null,
    why: typeof v.why === 'string' ? v.why : null,
    message: row.messageId,
    hash: typeof v.hash === 'string' ? v.hash : null,
  };
  return out;
}

const signatureOf = (c: Omit<CheckInRow, 'id' | 'at' | 'message'>) =>
  JSON.stringify({
    slot: c.slot,
    by: c.by,
    outcome: c.outcome,
    hold: c.hold ?? null,
    why: c.why ?? null,
    hash: c.hash ?? null,
  });

/** Records a check-in decided; returns its row's id. */
export function recordCheckIn(db: Db, c: Omit<CheckInRow, 'id'>): string {
  const id = newId();
  db.insert(t.masterEvents)
    .values({
      id,
      hostedId: '',
      kind: CHECKIN_KIND,
      signature: signatureOf(c),
      messageId: c.message ?? null,
      at: c.at,
    })
    .run();
  return id;
}

/** Changes how a recorded check-in ended (its turn failed or was stopped). */
export function endCheckIn(
  db: Db,
  id: string,
  outcome: MasterCheckInOutcome,
  why: string | null,
): void {
  const row = db.select().from(t.masterEvents).where(eq(t.masterEvents.id, id)).get();
  const c = row ? parse(row) : null;
  if (!c) return;
  db.update(t.masterEvents)
    .set({ signature: signatureOf({ ...c, outcome, why }) })
    .where(eq(t.masterEvents.id, id))
    .run();
}

/** The check-ins recorded, newest first. */
export function recentCheckIns(db: Db, limit = ROWS_READ): CheckInRow[] {
  return db
    .select()
    .from(t.masterEvents)
    .where(and(eq(t.masterEvents.kind, CHECKIN_KIND), eq(t.masterEvents.hostedId, '')))
    .orderBy(desc(t.masterEvents.at))
    .limit(limit)
    .all()
    .flatMap((row) => parse(row) ?? []);
}

/** The newest check-in, or the newest that matches. */
export function lastCheckIn(
  db: Db,
  match: (c: CheckInRow) => boolean = () => true,
): CheckInRow | null {
  return recentCheckIns(db).find(match) ?? null;
}

/** The newest slot the schedule decided (whatever the outcome), or null. */
export function decidedSlot(db: Db): number | null {
  const slots = recentCheckIns(db)
    .filter((c) => c.by === 'schedule')
    .map((c) => c.slot);
  return slots.length > 0 ? Math.max(...slots) : null;
}

/** Check-ins on or off, the times, the next one and the last one's outcome. */
export function checkInStatus(db: Db, now: number): MasterCheckIns {
  const s = getSettings(db);
  const on = s.masterCheckIns === true;
  const times = checkInTimes(s.masterCheckInTimes);
  const last = lastCheckIn(db);
  return {
    on,
    times,
    nextAt: on ? nextSlot(times, now) : null,
    last: last
      ? {
          slot: last.slot,
          at: last.at,
          by: last.by,
          outcome: last.outcome,
          hold: last.hold ?? null,
          why: last.why ?? null,
          message: last.message ?? null,
        }
      : null,
  };
}

/** `vitrine master status`'s line, with times as `clock` writes them. */
export function checkInLine(status: MasterCheckIns, clock: (ms: number) => string): string {
  if (!status.on) return 'Check-ins: off (Settings, Master, Check-ins)';
  const parts = [`Check-ins: on at ${status.times.join(', ')}`];
  if (status.nextAt !== null) parts.push(`next at ${clock(status.nextAt)}`);
  const last = status.last;
  if (last) {
    const what =
      last.outcome === 'sent'
        ? 'sent'
        : last.outcome === 'nothing'
          ? 'nothing new'
          : `${last.outcome}${last.why ? `: ${last.why}` : ''}`;
    parts.push(`the last at ${clock(last.slot)}: ${what}`);
  }
  return parts.join('; ');
}
