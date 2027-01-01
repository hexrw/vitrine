// The one restart of the session daemon that was asked for and waits for a quiet moment
// (docs/sessions.md, "Restarting the daemon when nothing works"): who asked, when, and the latest
// moment. One row of `settings` that is no setting, with how the last one ended, so the command and
// the server meet in the store and a server that starts again goes on waiting. The server alone
// restarts (src/server/daemon-restart.ts); what the Inbox is told is daemon-restart-told.ts.
//
// Who may: the owner asks, changes and calls off any. A Claude Code session may ask too, since a
// session deploys, and changes or calls off only what it asked for itself: the owner's request, and
// another session's, stand as they are.
import { eq } from 'drizzle-orm';
import { RESTART_WAIT_MS, restartWaitRefusal } from '../shared/daemon-restart.ts';
import type { DaemonRestartEnd, DaemonRestartRequest } from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import * as t from './schema.ts';

const KEY = 'daemonRestartAsked';

interface Kept {
  request: DaemonRestartRequest | null;
  last: DaemonRestartEnd | null;
}

/** Who asks or calls off: the owner, or a session by its id. */
export type Asker =
  | { by: 'owner' }
  | { by: 'session'; sessionId: string | null; title: string | null };

const isRequest = (v: unknown): v is DaemonRestartRequest => {
  const r = v as Partial<DaemonRestartRequest> | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.id === 'string' &&
    (r.by === 'owner' || r.by === 'session') &&
    typeof r.askedAt === 'number' &&
    typeof r.until === 'number'
  );
};

const isEnd = (v: unknown): v is DaemonRestartEnd => {
  const e = v as Partial<DaemonRestartEnd> | null;
  return !!e && typeof e === 'object' && typeof e.at === 'number' && typeof e.how === 'string';
};

/** The request that waits and how the last one ended; neither when the row cannot be read. */
export function daemonRestart(db: Db): Kept {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, KEY))
    .get();
  try {
    const kept = JSON.parse(row?.value ?? '{}') as Record<string, unknown>;
    return {
      request: isRequest(kept.request) ? kept.request : null,
      last: isEnd(kept.last) ? kept.last : null,
    };
  } catch {
    return { request: null, last: null };
  }
}

/** The request that waits; null for none. */
export const pendingRestart = (db: Db): DaemonRestartRequest | null => daemonRestart(db).request;

function write(db: Db, kept: Kept, now: number): void {
  const value = JSON.stringify(kept);
  db.insert(t.settings)
    .values({ key: KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: now } })
    .run();
}

/** Whether `asker` may change or call off this request. */
export const mayChange = (request: DaemonRestartRequest, asker: Asker): boolean =>
  asker.by === 'owner' ||
  (request.by === 'session' && asker.sessionId !== null && request.sessionId === asker.sessionId);

export type AskOutcome =
  /** kept: someone else's stands, unchanged; going: it restarts at this moment. */
  | { outcome: 'asked' | 'changed' | 'kept' | 'going'; request: DaemonRestartRequest }
  | { refused: string };

/** Asks for the restart, or changes the one that waits. `waitMs`: the longest it may wait. */
export function askRestart(
  db: Db,
  asker: Asker,
  waitMs: number = RESTART_WAIT_MS,
  now = Date.now(),
): AskOutcome {
  const refused = restartWaitRefusal(waitMs);
  if (refused) return { refused };
  return atomic(db, (): AskOutcome => {
    const { request: old, last } = daemonRestart(db);
    if (old?.goingAt !== undefined) return { outcome: 'going', request: old };
    if (old && !mayChange(old, asker)) return { outcome: 'kept', request: old };
    const request: DaemonRestartRequest = {
      // The owner who takes over a session's request makes it theirs, under the same id.
      id: old?.id ?? newId(),
      by: asker.by,
      sessionId: asker.by === 'session' ? asker.sessionId : null,
      title: asker.by === 'session' ? asker.title : null,
      askedAt: old?.askedAt ?? now,
      until: now + waitMs,
    };
    write(db, { request, last }, now);
    return { outcome: old ? 'changed' : 'asked', request };
  });
}

export type CancelOutcome =
  | { cancelled: DaemonRestartRequest }
  | { refused: 'none' | 'not-yours' | 'going' };

/** Calls off the one that waits. */
export function cancelRestart(db: Db, asker: Asker, now = Date.now()): CancelOutcome {
  return atomic(db, (): CancelOutcome => {
    const { request } = daemonRestart(db);
    if (!request) return { refused: 'none' };
    if (!mayChange(request, asker)) return { refused: 'not-yours' };
    if (request.goingAt !== undefined) return { refused: 'going' };
    write(db, { request: null, last: { at: now, how: 'cancelled' } }, now);
    return { cancelled: request };
  });
}

/** Marks that it restarts now; false when it was called off or changed since it was read. */
export function beginRestart(db: Db, read: DaemonRestartRequest, now = Date.now()): boolean {
  return atomic(db, () => {
    const { request, last } = daemonRestart(db);
    if (!request || request.id !== read.id || request.until !== read.until) return false;
    write(db, { request: { ...request, goingAt: now }, last }, now);
    return true;
  });
}

/** Ends a request with how; false when it is no longer the one that waits. */
export function endRestart(db: Db, id: string, end: DaemonRestartEnd): boolean {
  return atomic(db, () => {
    if (daemonRestart(db).request?.id !== id) return false;
    write(db, { request: null, last: end }, end.at);
    return true;
  });
}
