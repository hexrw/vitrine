// What the worktrees keep in the store, each a row of `settings` that is no setting: the command of
// a project for a new worktree, and the worktrees removed in the last hour, which can be made again
// (docs/worktrees.md).
import { eq } from 'drizzle-orm';
import type { WorktreeRemoved } from '../shared/types.ts';
import type { Db } from './db.ts';
import { HostedError } from './hosted.ts';
import * as t from './schema.ts';

const setupKey = (projectId: string) => `worktreeSetup:${projectId}`;
const REMOVED = 'worktreesRemoved';
export const COMMAND_MAX = 1000;
/** How long a removal can be undone. */
export const UNDO_MS = 60 * 60_000;
const REMOVED_MAX = 50;

function kept(db: Db, key: string): unknown {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, key))
    .get();
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function keep(db: Db, key: string, value: unknown, now = Date.now()): void {
  if (value === null) {
    db.delete(t.settings).where(eq(t.settings.key, key)).run();
    return;
  }
  const row = { value: JSON.stringify(value), updatedAt: now };
  db.insert(t.settings)
    .values({ key, ...row })
    .onConflictDoUpdate({ target: t.settings.key, set: row })
    .run();
}

/** The command a project's new worktree needs (installing packages, say); null when none is set. */
export function setupOf(db: Db, projectId: string): string | null {
  const said = kept(db, setupKey(projectId));
  return typeof said === 'string' && said ? said : null;
}

/** Sets it, or takes it away with an empty one. Vitrine shows it and never runs it. */
export function setSetup(db: Db, projectId: string, command: string | null): string | null {
  if (!db.select().from(t.projects).where(eq(t.projects.id, projectId)).get()) {
    throw new HostedError('No such project.', 404);
  }
  const text = command?.trim() ?? '';
  if (text.length > COMMAND_MAX) {
    throw new HostedError(`A setup command has at most ${COMMAND_MAX} characters.`);
  }
  // A control character could hide the rest of the line where it is shown and pasted.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
  if (/[\x00-\x1f\x7f]/.test(text)) {
    throw new HostedError('A setup command is one line: join commands with &&.');
  }
  keep(db, setupKey(projectId), text || null);
  return text || null;
}

export interface RemovedRow extends WorktreeRemoved {
  /** The main checkout it belonged to, and the commit it was on. */
  checkout: string;
  head: string;
}

/** The worktrees that can still be made again, newest first. */
export function removedTrees(db: Db, now = Date.now()): RemovedRow[] {
  const said = kept(db, REMOVED);
  return Array.isArray(said) ? (said as RemovedRow[]).filter((r) => r.until > now) : [];
}

export function noteRemoved(db: Db, row: RemovedRow, now = Date.now()): void {
  const others = removedTrees(db, now).filter((r) => r.path !== row.path);
  keep(db, REMOVED, [row, ...others].slice(0, REMOVED_MAX), now);
}

export function forgetRemoved(db: Db, id: string, now = Date.now()): void {
  const left = removedTrees(db, now).filter((r) => r.id !== id);
  keep(db, REMOVED, left.length > 0 ? left : null, now);
}
