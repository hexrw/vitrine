// Where each session started, as the server first knew it, for the rules of the allow list
// (src/core/system-requests.ts). A session's row follows what it says of itself: `vitrine set
// --project` names another project, and its folder follows Claude Code's live file, which its own
// shell can write. So what a rule may hang on is written down once and never again: the folder
// Vitrine started it in, or else the first one its live file had, and the checkout around that
// folder. Its project is the one the store has that checkout under, whatever the session goes by.
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from './db.ts';
import { HOST } from './paths.ts';
import { locate, throwawayFolder } from './projects.ts';
import * as t from './schema.ts';

export interface SessionStart {
  /** The folder it started in; null when nothing says. */
  folder: string | null;
  /** The main checkout around that folder, or the folder itself; '' when nothing says. */
  root: string;
  /** The project that has `root` among its folders. */
  projectId: string | null;
}

/** The folder of the oldest record Vitrine ran this session by. */
const hostedFolder = (db: Db, sessionId: string): string | undefined =>
  db
    .select({ cwd: t.hostedSessions.cwd })
    .from(t.hostedSessions)
    .where(eq(t.hostedSessions.claudeSessionId, sessionId))
    .orderBy(asc(t.hostedSessions.createdAt), asc(t.hostedSessions.id))
    .get()?.cwd;

const kept = (db: Db, sessionId: string) =>
  db.select().from(t.sessionStarts).where(eq(t.sessionStarts.sessionId, sessionId)).get();

/** Which of these sessions have their start written down. */
export const startsKept = (db: Db, ids: readonly string[]): Set<string> =>
  new Set(
    db
      .select({ id: t.sessionStarts.sessionId })
      .from(t.sessionStarts)
      .where(inArray(t.sessionStarts.sessionId, [...ids]))
      .all()
      .map((row) => row.id),
  );

/** Writes down where a session started; nothing for one that is known. `cwd`: where it is now. */
export function keepStart(db: Db, sessionId: string, cwd: string | null): void {
  if (kept(db, sessionId)) return;
  const folder = hostedFolder(db, sessionId) ?? cwd;
  if (!folder) return;
  const where = locate(folder);
  db.insert(t.sessionStarts)
    .values({ sessionId, folder, root: where.mainRoot ?? where.folder })
    .onConflictDoNothing()
    .run();
}

/** Where a session started; `cwd`, for one not written down yet, is where it is now. */
export function startOf(db: Db, sessionId: string, cwd: string | null): SessionStart {
  keepStart(db, sessionId, cwd);
  const start = kept(db, sessionId);
  if (!start) return { folder: null, root: '', projectId: null };
  const { folder, root } = start;
  const project = throwawayFolder(folder)
    ? undefined
    : db
        .select({ id: t.projectRoots.projectId })
        .from(t.projectRoots)
        .where(and(eq(t.projectRoots.host, HOST), eq(t.projectRoots.path, root)))
        .get();
  return { folder, root, projectId: project?.id ?? null };
}
