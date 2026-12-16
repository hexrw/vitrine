// Renaming a session: the one way the web server does it (the session's page, the Sessions list)
// and the way for the command and the helper to do it. Like archive.ts beside it, it talks to the
// session daemon as a client; the daemon itself never runs it.
//
// A session has one title (src/shared/session-title.ts). Rename writes the owner's name in both
// places that rule reads: every record that runs the session, through the daemon while it runs
// (the records are its then) or in the store alone without one, and the board's row for the
// Claude session (sessions.given_title), so the name holds for a session Vitrine does not run, and
// no title Claude Code gives the session later replaces it. An empty name clears both: the
// automatic title again.
import type { Db } from '../core/db.ts';
import { giveTitle } from '../core/given-titles.ts';
import { getHosted, listHosted, renameHosted, toHosted } from '../core/hosted.ts';
import { cleanTitle } from '../shared/session-title.ts';
import type { HostedSession, SessionTitleResponse } from '../shared/types.ts';
import { call, DaemonUnavailable } from './client.ts';

export interface RenameOptions {
  socket?: string;
}

/**
 * Renames a session, given its Claude session id (every record that runs it is renamed with it)
 * or a record's id (that record, and its Claude session). Null when neither the board nor a record
 * knows the id. The daemon's refusals (DaemonError) are thrown.
 */
export async function renameSession(
  db: Db,
  id: string,
  title: string | null,
  opts: RenameOptions = {},
): Promise<SessionTitleResponse | null> {
  const clean = cleanTitle(title);
  const own = getHosted(db, id);
  const claudeId = own ? own.claudeSessionId : id;
  const records = own ? [own] : listHosted(db).filter((r) => r.claudeSessionId === id);
  const hosted: HostedSession[] = [];
  for (const record of records) {
    try {
      hosted.push(await call('rename', { id: record.id, title: clean }, opts));
    } catch (error) {
      if (!(error instanceof DaemonUnavailable)) throw error;
      hosted.push(toHosted(renameHosted(db, record.id, clean)));
    }
  }
  // After the records, which the daemon may refuse: the board's row, when the board has one.
  const named = claudeId !== null && giveTitle(db, claudeId, clean);
  if (records.length === 0 && !named) return null;
  return { sessionId: named ? claudeId : null, givenTitle: clean, hosted };
}
