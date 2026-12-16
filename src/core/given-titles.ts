// The titles given to sessions (src/shared/session-title.ts), by Claude session id: a record's
// where Vitrine runs the session, else the name the owner gave it with Rename (sessions.given_title,
// src/daemon/rename.ts). What the board, the Inbox, To do, Usage and the helper name a session by,
// as the Sessions list does. Apart from hosted.ts so the store can use it without a cycle.
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { cleanTitle, givenTitle } from '../shared/session-title.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';

/**
 * The titles given to sessions (titleGiven in src/shared/session-title.ts), by Claude session id,
 * for every page and notification that names a session: of those ids, or of all. The newest
 * record of a Claude session with a title of its own wins; then the owner's name for it.
 */
export function givenTitles(db: Db, claudeIds?: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (claudeIds && claudeIds.length === 0) return out;
  const rows = db
    .select({
      claudeId: t.hostedSessions.claudeSessionId,
      title: t.hostedSessions.title,
      cwd: t.hostedSessions.cwd,
      origin: t.hostedSessions.origin,
      claudeTitle: t.sessions.name,
    })
    .from(t.hostedSessions)
    .leftJoin(t.sessions, eq(t.sessions.id, t.hostedSessions.claudeSessionId))
    .where(
      and(
        isNotNull(t.hostedSessions.claudeSessionId),
        isNotNull(t.hostedSessions.title),
        claudeIds ? inArray(t.hostedSessions.claudeSessionId, [...claudeIds]) : undefined,
      ),
    )
    .orderBy(desc(t.hostedSessions.updatedAt))
    .all();
  for (const r of rows) {
    if (!r.claudeId || out.has(r.claudeId)) continue;
    const given = givenTitle(r, r.claudeTitle);
    if (given) out.set(r.claudeId, given);
  }
  const named = db
    .select({ id: t.sessions.id, title: t.sessions.givenTitle })
    .from(t.sessions)
    .where(
      and(
        isNotNull(t.sessions.givenTitle),
        claudeIds ? inArray(t.sessions.id, [...claudeIds]) : undefined,
      ),
    )
    .all();
  for (const r of named) {
    const title = r.title?.trim();
    if (title && !out.has(r.id)) out.set(r.id, title);
  }
  return out;
}

/**
 * Keeps the name the owner gave a session the board knows (cleaned as Rename stores it; empty or
 * null goes back to the automatic title). False when the board has no such session. Rename itself
 * is renameSession (src/daemon/rename.ts), which also renames the records that run it.
 */
export function giveTitle(db: Db, sessionId: string, title: string | null): boolean {
  return (
    db
      .update(t.sessions)
      .set({ givenTitle: cleanTitle(title) })
      .where(eq(t.sessions.id, sessionId))
      .returning({ id: t.sessions.id })
      .all().length > 0
  );
}

/** The given title of one Claude session, when Vitrine runs it under one. */
export const givenTitleOf = (db: Db, claudeId: string): string | null =>
  givenTitles(db, [claudeId]).get(claudeId) ?? null;
