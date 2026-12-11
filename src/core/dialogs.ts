// Claude Code's own dialogs that sessions wait on now, for the To do page: a question dialog
// (AskUserQuestion) with its questions as the transcript has them (the calls reader, calls.ts),
// a permission prompt with the tool and what it wants to do (decisions.ts), or something else
// Claude Code waits on. Read from Claude Code's live session files and transcripts; nothing is
// stored.
import type { TodoDialog } from '../shared/types.ts';
import { sessionAsking } from './calls.ts';
import type { Db } from './db.ts';
import { needsYou } from './decisions.ts';
import type { LiveRecord } from './hosted.ts';
import { locateTranscript } from './indexer.ts';
import { readLive } from './sessions.ts';
import { getSession } from './store.ts';
import { sessionsOf } from './todo.ts';

/** The transcript of a session: its folder from Claude's live file, else the board's. */
const locator = (db: Db, id: string, cwd: string | null) => () =>
  locateTranscript(id, cwd ?? getSession(db, id)?.cwd ?? null);

/** The dialogs running sessions wait on, the newest wait first. */
export function waitingDialogs(
  db: Db,
  live: ReadonlyMap<string, LiveRecord> = readLive(),
): TodoDialog[] {
  const waiting = [...live].filter(([, rec]) => rec.status === 'waiting');
  if (waiting.length === 0) return [];
  const sessions = sessionsOf(
    db,
    waiting.map(([id]) => id),
  );
  const out: TodoDialog[] = [];
  for (const [id, rec] of waiting) {
    const session = sessions.get(id);
    if (!session) continue;
    const waitingFor = rec.waitingFor ?? null;
    const asking = sessionAsking(id, locator(db, id, rec.cwd ?? null), {
      waitingFor,
      cwd: rec.cwd ?? null,
    });
    const statusAt = rec.statusAt ?? getSession(db, id)?.statusAt ?? null;
    if (asking) {
      out.push({
        session,
        kind: 'question',
        waitingFor,
        asking,
        tool: null,
        action: null,
        since: statusAt ?? asking.at,
      });
      continue;
    }
    const needs = needsYou(db, { id, status: 'waiting', waitingFor, statusAt });
    out.push({
      session,
      kind: needs?.kind === 'permission' ? 'permission' : 'other',
      waitingFor,
      asking: null,
      tool: needs?.tool ?? null,
      action: needs?.action ?? null,
      since: needs?.since ?? statusAt,
    });
  }
  return out.sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
}
