// The titles given to the sessions Vitrine runs (src/shared/session-title.ts), by Claude session
// id: what the board, the Inbox, To do, Usage and the helper name a session by, as the Sessions
// list does. Apart from hosted.ts so the store can use it without a cycle.
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { givenTitle } from '../shared/session-title.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';

/**
 * The titles given to the sessions Vitrine runs (src/shared/session-title.ts), by Claude session
 * id, for every page and notification that names a session: of those ids, or of all. The newest
 * record of a Claude session wins.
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
  return out;
}

/** The given title of one Claude session, when Vitrine runs it under one. */
export const givenTitleOf = (db: Db, claudeId: string): string | null =>
  givenTitles(db, [claudeId]).get(claudeId) ?? null;
