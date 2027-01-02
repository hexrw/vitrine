// The Inbox's side of blockers (docs/blocked.md): one notification each, when it begins to stand;
// read by itself once it clears. Told on the system too (src/shared/notice-kinds.ts).
import { eq } from 'drizzle-orm';
import { blockedLine } from '../shared/blocked-words.ts';
import type { Blocker } from '../shared/types.ts';
import { hostedFor } from './answers.ts';
import { type BlockedCall, type Kept, keepBlocked, liftBlocked } from './blocked.ts';
import type { Db } from './db.ts';
import { sessionNames } from './desktop.ts';
import { markRead, raiseQuietly } from './inbox.ts';
import * as t from './schema.ts';
import { getSession } from './store.ts';

type Notify = (sessions?: readonly string[]) => void;

const keyOf = (b: Pick<Blocker, 'id'>): string => `blocked:${b.id}`;

/** Tells the Inbox of a blocker that is new, or stands again. */
export function tellBlocker(db: Db, b: Blocker, notify?: Notify, now = Date.now()): void {
  raiseQuietly(
    db,
    {
      kind: 'blocked',
      title: blockedLine(b),
      // The title may be the session's own words: what was refused stands under it.
      body: [b.refused && `Refused: ${b.refused.text}`, b.why, b.step].filter(Boolean).join('\n'),
      about: getSession(db, b.sessionId) ? { type: 'session', id: b.sessionId } : null,
      key: keyOf(b),
    },
    { now },
    notify,
  );
}

/** Nothing waits on these any more: their notifications are read. */
export function settleBlockers(
  db: Db,
  blockers: readonly Pick<Blocker, 'id'>[],
  now = Date.now(),
): void {
  for (const b of blockers) {
    const row = db
      .select({ id: t.notifications.id })
      .from(t.notifications)
      .where(eq(t.notifications.key, keyOf(b)))
      .get();
    if (row) markRead(db, [row.id], true, now, true);
  }
}

/** Keeps a refusal and tells of the blocker it makes. */
export function tellBlocked(
  db: Db,
  call: BlockedCall,
  notify?: Notify,
  now = Date.now(),
): Kept | null {
  const kept = keepBlocked(db, call, now);
  if (kept?.blocker && kept.fresh) tellBlocker(db, kept.blocker, notify, now);
  return kept;
}

/** A session asked this server for what only the owner does (src/server/owner-only.ts). */
export function refusedRoute(
  db: Db,
  { sessionId, cwd }: { sessionId: string; cwd: string | null },
  asked: string,
  why: string,
  notify?: Notify,
): void {
  try {
    const kept = tellBlocked(
      db,
      {
        sessionId,
        hostedId: hostedFor(db, sessionId)?.id ?? null,
        tool: 'Vitrine',
        input: { asked },
        by: 'vitrine',
        guard: 'owner-only',
        reason: why,
        cwd,
      },
      notify,
    );
    if (kept) notify?.([sessionId]);
  } catch (error) {
    console.error('vitrine: a refused request could not be kept:', error);
  }
}

/** A call ran: what it lifts clears, in the Inbox too. */
export function tellRan(
  db: Db,
  call: Parameters<typeof liftBlocked>[1],
  options: Parameters<typeof liftBlocked>[2] = {},
): void {
  settleBlockers(db, liftBlocked(db, call, options), options.now);
}

/** What the lists call these sessions, and the record that runs each. */
export function sessionTitles(
  db: Db,
  ids: readonly string[],
): Map<string, { title: string; hostedId: string | null }> {
  const nameOf = sessionNames(db, [...ids]);
  return new Map(
    ids.map((id) => {
      const { title, hostedId } = nameOf(id);
      return [id, { title, hostedId: hostedId ?? hostedFor(db, id)?.id ?? null }];
    }),
  );
}
