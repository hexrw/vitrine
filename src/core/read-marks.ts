// Up to when the owner looked at each hosted session and at the home pane, one mark each for the
// person rather than for a browser (docs/remote.md, "What follows you"): a session read on the Mac
// has no news on the phone. The pages mark (POST /api/hosted-sessions/read-marks) and get the marks
// with the Sessions list; which row they make news is the page's (web/src/lib/terminal-list.ts,
// unseen). A mark only moves forward: the later look wins, whichever device sends it.
import { eq, inArray, notInArray } from 'drizzle-orm';
import type { ReadMarks, ReadMarksInput } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { type HostedRow, hasTerminal } from './hosted.ts';
import * as t from './schema.ts';

/** At most this many sessions in one request; the rest are left out. */
export const MARKS_MAX = 5000;

const moment = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

function ownerMarks(db: Db): Map<string, number> {
  return new Map(
    db
      .select()
      .from(t.ownerMarks)
      .all()
      .map((r) => [r.name, r.at]),
  );
}

/** Every mark, for the Sessions list's answer. */
export function listReadMarks(db: Db, now = Date.now()): ReadMarks {
  const own = ownerMarks(db);
  return {
    sessions: Object.fromEntries(
      db
        .select()
        .from(t.readMarks)
        .all()
        .map((r) => [r.hostedId, r.seenAt]),
    ),
    since: own.get('since') ?? now,
    home: own.get('home') ?? null,
  };
}

/**
 * Keeps the marks sent, each only when it is later than the one kept, never later than now. They
 * come by the sender's clock, moved to this one by the difference between the two. A session Vitrine
 * does not have is left out. `moved` says which marks changed, for the other open pages.
 */
export function keepReadMarks(
  db: Db,
  input: ReadMarksInput,
  now = Date.now(),
): { marks: ReadMarks; moved: { sessions: Record<string, number>; home: number | null } } {
  const offset = now - (moment(input.now) ?? now);
  const here = (value: unknown): number | null => {
    const at = moment(value);
    return at === null ? null : Math.min(now, Math.max(1, Math.round(at + offset)));
  };
  return atomic(db, () => {
    const sent = Object.entries(input.sessions ?? {}).slice(0, MARKS_MAX);
    const ids = sent.map(([id]) => id);
    const known = new Set<string>(
      ids.length === 0
        ? []
        : db
            .select({ id: t.hostedSessions.id })
            .from(t.hostedSessions)
            .where(inArray(t.hostedSessions.id, ids))
            .all()
            .map((r) => r.id),
    );
    const kept = new Map<string, number>(
      known.size === 0
        ? []
        : db
            .select()
            .from(t.readMarks)
            .where(inArray(t.readMarks.hostedId, [...known]))
            .all()
            .map((r): [string, number] => [r.hostedId, r.seenAt]),
    );
    const sessions: Record<string, number> = {};
    const moved: Record<string, number> = {};
    for (const [id, value] of sent) {
      if (!known.has(id)) continue;
      const at = here(value);
      const was = kept.get(id) ?? 0;
      if (at !== null && at > was) {
        db.insert(t.readMarks)
          .values({ hostedId: id, seenAt: at })
          .onConflictDoUpdate({ target: t.readMarks.hostedId, set: { seenAt: at } })
          .run();
        moved[id] = at;
      }
      const stands = Math.max(at ?? 0, was);
      if (stands > 0) sessions[id] = stands;
    }

    const own = ownerMarks(db);
    const setOwn = (name: 'home' | 'since', at: number) =>
      db
        .insert(t.ownerMarks)
        .values({ name, at })
        .onConflictDoUpdate({ target: t.ownerMarks.name, set: { at } })
        .run();
    const homeWas = own.get('home') ?? 0;
    const home = here(input.home);
    const homeMoved = home !== null && home > homeWas ? home : null;
    if (homeMoved !== null) setOwn('home', homeMoved);
    // The earliest beginning any browser had: what it still showed as news stays news.
    const sinceWas = own.get('since') ?? now;
    const since = Math.min(here(input.since) ?? sinceWas, sinceWas);
    if (since !== own.get('since')) setOwn('since', since);

    return {
      marks: { sessions, since, home: homeMoved ?? (homeWas > 0 ? homeWas : null) },
      moved: { sessions: moved, home: homeMoved },
    };
  });
}

/**
 * When the owner last had the session open; 0 when never. For one in a terminal the daemon writes it
 * as a page attaches. Through the Agent SDK no page does (only the server, for all of them), so it is
 * the mark the pages leave, which also moves while one shows what the session writes: not for what
 * counts how long a session went on alone.
 */
export function openedAt(
  db: Db,
  row: Pick<HostedRow, 'id' | 'backing' | 'lastAttachedAt'>,
): number {
  if (hasTerminal(row)) return row.lastAttachedAt ?? 0;
  const mark = db.select().from(t.readMarks).where(eq(t.readMarks.hostedId, row.id)).get();
  return mark?.seenAt ?? 0;
}

/** A session removed: its mark goes. */
export function forgetReadMark(db: Db, hostedId: string): void {
  db.delete(t.readMarks).where(eq(t.readMarks.hostedId, hostedId)).run();
}

/** The hourly sweep's part: the marks of sessions Vitrine no longer has go. */
export function sweepReadMarks(db: Db): void {
  db.delete(t.readMarks)
    .where(
      notInArray(
        t.readMarks.hostedId,
        db.select({ id: t.hostedSessions.id }).from(t.hostedSessions),
      ),
    )
    .run();
}
