// Which session archived another one by command (docs/sessions.md, "Sent by command"). The record
// says only `owner` (ArchivedWhy), since the command does what the owner's Archive does; the send
// kept just before it (src/core/session-sends.ts) names the session, so every place that says why a
// session is archived can say who did it. Reads the titles by itself: src/core/store.ts asks here.
import { and, eq } from 'drizzle-orm';
import { sessionTitle } from '../shared/session-title.ts';
import type { SessionSender } from '../shared/types.ts';
import type { Db } from './db.ts';
import { givenTitleOf } from './given-titles.ts';
import * as t from './schema.ts';

/**
 * How long before the archive its send may have been kept: the command writes the two one after the
 * other. An archive later than that is somebody else's, the owner's own after a Bring back.
 */
const ARCHIVE_WINDOW_MS = 10_000;

/** What an archived row says of itself, a hosted record's or a board session's. */
export interface ArchivedRow {
  /** The hosted record, when it is one. */
  hostedId?: string;
  /** Its Claude session. */
  sessionId: string | null;
  archivedAt: number | null | undefined;
  archivedWhy: string | null | undefined;
}

function shown(db: Db, id: string | null, title: string | null): SessionSender {
  const row = id
    ? db
        .select({ id: t.sessions.id, name: t.sessions.name, cwd: t.sessions.cwd })
        .from(t.sessions)
        .where(eq(t.sessions.id, id))
        .get()
    : undefined;
  if (!row) return { by: 'session', sessionId: null, title };
  return {
    by: 'session',
    sessionId: row.id,
    title: sessionTitle({ ...row, givenTitle: givenTitleOf(db, row.id) }),
  };
}

/** The sessions that archived these by command, by the row's place in `rows`. */
export function archivedFrom(db: Db, rows: readonly ArchivedRow[]): Map<number, SessionSender> {
  const found = new Map<number, SessionSender>();
  // Any other reason names who or what did it already.
  const asked = rows.flatMap((row, at) =>
    row.archivedAt && (row.archivedWhy ?? 'owner') === 'owner' ? [{ row, at }] : [],
  );
  if (asked.length === 0) return found;
  const sends = db
    .select()
    .from(t.sessionSends)
    .where(and(eq(t.sessionSends.via, 'archive'), eq(t.sessionSends.sender, 'session')))
    .all();
  for (const { row, at } of asked) {
    const archivedAt = row.archivedAt ?? 0;
    const send = sends.find(
      (s) =>
        ((row.hostedId !== undefined && s.hostedId === row.hostedId) ||
          (row.sessionId !== null && s.sessionId === row.sessionId)) &&
        s.createdAt <= archivedAt &&
        s.createdAt >= archivedAt - ARCHIVE_WINDOW_MS,
    );
    if (send) found.set(at, shown(db, send.fromSessionId, send.fromTitle));
  }
  return found;
}

/** The records with the session that archived each by command, where one did. */
export function withArchivedFrom<
  S extends {
    id: string;
    claudeSessionId: string | null;
    archivedAt?: number | null;
    archivedWhy?: string | null;
  },
>(db: Db, sessions: S[]): (S & { archivedFrom?: SessionSender })[] {
  const from = archivedFrom(
    db,
    sessions.map((s) => ({
      hostedId: s.id,
      sessionId: s.claudeSessionId,
      archivedAt: s.archivedAt,
      archivedWhy: s.archivedWhy,
    })),
  );
  if (from.size === 0) return sessions;
  return sessions.map((s, at) => {
    const by = from.get(at);
    return by ? { ...s, archivedFrom: by } : s;
  });
}
