// Which Claude sessions Vitrine ran through the Agent SDK (sessions.sdk_at; docs/sessions.md,
// "What Resume lists"). A transcript cannot tell: its first line says "sdk" for such a session as for a
// script's `claude -p`. The record of the session can, and goes when the session is taken off the
// list. So the web server marks the session while the record is there, whoever started it, and the
// Resume list reads the mark.
import type { Db } from './db.ts';

/** Marks each session whose record runs through the Agent SDK; returns those marked now. */
export function markSdkSessions(db: Db, now = Date.now()): string[] {
  // Asked first: an update that finds nothing takes the write lock all the same.
  const ids = (
    db.sqlite
      .query(
        `SELECT s.id AS id FROM hosted_sessions h JOIN sessions s ON s.id = h.claude_session_id
          WHERE h.backing = 'chat' AND s.sdk_at IS NULL`,
      )
      .all() as { id: string }[]
  ).map((r) => r.id);
  const mark = db.sqlite.query('UPDATE sessions SET sdk_at = ? WHERE id = ? AND sdk_at IS NULL');
  for (const id of ids) mark.run(now, id);
  return ids;
}
