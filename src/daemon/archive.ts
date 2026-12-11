// What the command and the web server do to a hosted session's life cycle through the session
// daemon (docs/sessions.md, "Life cycle"): put it to sleep (SIGHUP, as every session when the
// daemon stops, so it resumes where it was), archive and bring back, and the life-cycle fields an
// older daemon does not send. The rules are src/core/lifecycle.ts; the server's sweep and
// endpoints src/server/lifecycle.ts.
import type { Db } from '../core/db.ts';
import { lifecycleOf, listHosted } from '../core/hosted.ts';
import { archive, markSlept, unarchive } from '../core/lifecycle.ts';
import type { ArchivedWhy, HostedSession, HostedSleptWhy } from '../shared/types.ts';
import { call, DaemonUnavailable } from './client.ts';

export interface LifecycleOptions {
  socket?: string;
}

/**
 * Adds the record's life-cycle fields to what an older daemon answered without them (it reads
 * the same store, but not those columns).
 */
export function withLifecycle(db: Db, sessions: HostedSession[]): HostedSession[] {
  if (sessions.every((s) => s.keepAwake !== undefined)) return sessions;
  const rows = new Map(listHosted(db).map((r) => [r.id, r]));
  return sessions.map((s) => {
    const row = rows.get(s.id);
    return s.keepAwake !== undefined || !row ? s : { ...s, ...lifecycleOf(row) };
  });
}

/**
 * Puts a running session to sleep: the daemon ends it as it ends every session when it stops
 * (SIGHUP, as a terminal window closing), and the record says it sleeps and why, so it resumes
 * with `claude --resume` where it was when it is next opened.
 */
export async function putToSleep(
  db: Db,
  id: string,
  why: HostedSleptWhy,
  opts: LifecycleOptions = {},
): Promise<void> {
  await call('stop', { id }, opts);
  markSlept(db, id, why);
}

/**
 * Archives sessions or brings them back: hosted records by id and board sessions by their Claude
 * session id, each with its other side. Archiving puts what runs to sleep first. Returns the ids
 * of the board sessions touched (for the pages' change events) and of the hosted records.
 */
export async function archiveSessions(
  db: Db,
  ids: readonly string[],
  archived: boolean,
  why: ArchivedWhy = 'owner',
  opts: LifecycleOptions = {},
): Promise<{ hosted: string[]; claude: string[] }> {
  if (!archived) return unarchive(db, ids);
  const done = archive(db, ids, why);
  for (const id of done.running) {
    try {
      await putToSleep(db, id, 'archived', opts);
    } catch (error) {
      // No daemon: nothing of it runs any more.
      if (!(error instanceof DaemonUnavailable)) throw error;
    }
  }
  return { hosted: done.hosted, claude: done.claude };
}
