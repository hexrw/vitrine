// Threads: a session branched from another (its conversation copied into a session of its own;
// Claude Code says fork) and what it was branched from (docs/sessions.md, "Threads"). One row per
// branch in session_links, by Claude session ids. The first that knows a branch writes it:
// Vitrine's own action, the SessionStart hook on `source: fork`, or the head of its transcript
// (src/core/lineage.ts), read once per session (lineage_reads). A parent Vitrine does not have
// (another machine's, one removed) stays named by its id.

import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { sessionTitle } from '../shared/session-title.ts';
import type { HostedSession, ThreadSession } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { readLineage } from './lineage.ts';
import * as t from './schema.ts';

/**
 * What the copy is: a branch, a rewind (the copy carries on, the original is the version before),
 * a routine's run from a base session, or a session that went on after /clear, which copies
 * nothing and makes no thread.
 */
export type LinkKind = 'branch' | 'rewind' | 'base-run' | 'clear';
/** How it was learned. */
export type LinkSource = 'vitrine' | 'hook' | 'transcript';

export type SessionLink = typeof t.sessionLinks.$inferSelect;

export interface NewLink {
  sessionId: string;
  parentId: string;
  atUuid?: string | null;
  kind?: LinkKind;
  learned: LinkSource;
  madeBy?: string | null;
  madeByRef?: string | null;
  createdAt?: number;
}

const linkOf = (db: Db, id: string): SessionLink | undefined =>
  db.select().from(t.sessionLinks).where(eq(t.sessionLinks.sessionId, id)).get();

/** Not a session that only went on after /clear. */
const copied = ne(t.sessionLinks.kind, 'clear');

/** Whether `id` is `of` or was branched from it, through any number of branches. */
function descendsFrom(db: Db, id: string, of: string): boolean {
  const seen = new Set<string>();
  for (let at: string | undefined = id; at && !seen.has(at); at = linkOf(db, at)?.parentId) {
    if (at === of) return true;
    seen.add(at);
  }
  return false;
}

/** Gives the session and everything branched from it, however deep, the thread's root. */
function setRoot(db: Db, id: string, rootId: string): void {
  const ids = [id];
  // The list grows while it is walked; a link is never its own ancestor (recordLink).
  for (const at of ids) for (const branch of branchesOf(db, at)) ids.push(branch.sessionId);
  db.update(t.sessionLinks)
    .set({ rootId })
    .where(and(inArray(t.sessionLinks.sessionId, ids), copied))
    .run();
}

/**
 * Records what a session was branched from; true when that changed what is kept. The first that
 * knows wins: a known branch keeps its parent, and only a missing `atUuid` is filled in. A
 * transcript read again may correct what a transcript said before (its copy was still being
 * written). A session never becomes its own ancestor.
 */
export function recordLink(db: Db, link: NewLink): boolean {
  const { sessionId, parentId, learned } = link;
  const kind = link.kind ?? 'branch';
  if (!sessionId || !parentId) return false;
  return atomic(db, () => {
    if (descendsFrom(db, parentId, sessionId)) return false;
    const known = linkOf(db, sessionId);
    if (known && known.parentId === parentId) {
      if (known.atUuid || !link.atUuid) return false;
      db.update(t.sessionLinks)
        .set({ atUuid: link.atUuid })
        .where(eq(t.sessionLinks.sessionId, sessionId))
        .run();
      return true;
    }
    if (known && !(known.learned === 'transcript' && learned === 'transcript')) return false;
    // A session that went on after /clear starts a thread of its own.
    const rootId = kind === 'clear' ? sessionId : (linkOf(db, parentId)?.rootId ?? parentId);
    const row = {
      sessionId,
      parentId,
      rootId,
      atUuid: link.atUuid ?? null,
      kind,
      learned,
      madeBy: link.madeBy ?? null,
      madeByRef: link.madeByRef ?? null,
      createdAt: link.createdAt ?? Date.now(),
    };
    db.insert(t.sessionLinks)
      .values(row)
      .onConflictDoUpdate({ target: t.sessionLinks.sessionId, set: row })
      .run();
    if (kind !== 'clear') setRoot(db, sessionId, rootId);
    return true;
  });
}

/** Forgets what a session was branched from: a copy that never started. */
export function dropLink(db: Db, sessionId: string): void {
  db.delete(t.sessionLinks).where(eq(t.sessionLinks.sessionId, sessionId)).run();
}

/** What the session was branched from; null for one that is no branch. */
export function parentOf(db: Db, sessionId: string): SessionLink | null {
  const link = linkOf(db, sessionId);
  return link && link.kind !== 'clear' ? link : null;
}

/** The sessions branched from this one, in the order they were made. */
export function branchesOf(db: Db, sessionId: string): SessionLink[] {
  return db
    .select()
    .from(t.sessionLinks)
    .where(and(eq(t.sessionLinks.parentId, sessionId), copied))
    .orderBy(asc(t.sessionLinks.createdAt), asc(t.sessionLinks.sessionId))
    .all();
}

export interface Thread {
  /** The first session, by its id; Vitrine may not have it. */
  rootId: string;
  /** Every branch in it, a branch's own branches too, in the order they were made. */
  branches: SessionLink[];
}

/** The whole thread a session is in, from any of its sessions; null for one in no thread. */
export function threadOf(db: Db, sessionId: string): Thread | null {
  const rootId = parentOf(db, sessionId)?.rootId ?? sessionId;
  const branches = db
    .select()
    .from(t.sessionLinks)
    .where(and(eq(t.sessionLinks.rootId, rootId), copied))
    .orderBy(asc(t.sessionLinks.createdAt), asc(t.sessionLinks.sessionId))
    .all();
  return branches.length > 0 ? { rootId, branches } : null;
}

// ------------------------------------------------------------- reading a transcript's head

/** Whether the session's transcript was read for a link to the end of what it can say. */
export const lineageRead = (db: Db, sessionId: string): boolean =>
  db
    .select({ id: t.lineageReads.sessionId })
    .from(t.lineageReads)
    .where(eq(t.lineageReads.sessionId, sessionId))
    .get() !== undefined;

/**
 * Reads the head of the session's transcript for what it was branched from and keeps it. `settled`
 * says it need not be read again (kept too); `changed`, that a link was recorded.
 */
export function learnLineage(
  db: Db,
  sessionId: string,
  path: string,
): { settled: boolean; changed: boolean } {
  const { lineage, settled } = readLineage(path, sessionId);
  const changed =
    lineage !== null &&
    recordLink(db, {
      sessionId,
      parentId: lineage.parentId,
      atUuid: lineage.atUuid,
      learned: 'transcript',
      createdAt: lineage.branchedAt,
    });
  if (settled) {
    db.insert(t.lineageReads).values({ sessionId, readAt: Date.now() }).onConflictDoNothing().run();
  }
  return { settled, changed };
}

/**
 * What the SessionStart hook records when its `source` is fork. The hook names the new session
 * only: its parent is the session its terminal ran until now (`previousId`; null when Vitrine
 * runs no terminal for it), else what the transcript's head says, when the copy is written
 * already. With neither, the indexer reads it from the transcript later.
 */
export function linkFromHook(
  db: Db,
  {
    sessionId,
    transcriptPath,
    previousId,
  }: { sessionId: string; transcriptPath: string | null; previousId: string | null },
): boolean {
  const head = transcriptPath ? readLineage(transcriptPath, sessionId).lineage : null;
  const parentId = previousId ?? head?.parentId;
  if (!parentId) return false;
  return recordLink(db, {
    sessionId,
    parentId,
    atUuid: head?.parentId === parentId ? head.atUuid : null,
    learned: previousId ? 'hook' : 'transcript',
    createdAt: Date.now(),
  });
}

// ------------------------------------------------------------------------- what pages show

/** Those of the sessions Vitrine has, with the title every page names them by. */
function named(db: Db, ids: readonly string[]): Map<string, ThreadSession> {
  const out = new Map<string, ThreadSession>();
  if (ids.length === 0) return out;
  const wanted = [...new Set(ids)];
  const given = givenTitles(db, wanted);
  const add = (id: string, name: string | null, cwd: string | null) => {
    if (out.has(id)) return;
    const title = sessionTitle({ id, givenTitle: given.get(id) ?? null, name, cwd });
    out.set(id, { id, title });
  };
  for (const r of db
    .select({ id: t.sessions.id, name: t.sessions.name, cwd: t.sessions.cwd })
    .from(t.sessions)
    .where(inArray(t.sessions.id, wanted))
    .all()) {
    add(r.id, r.name, r.cwd);
  }
  // One it runs that the board has not seen yet.
  for (const r of db
    .select({ id: t.hostedSessions.claudeSessionId, cwd: t.hostedSessions.cwd })
    .from(t.hostedSessions)
    .where(inArray(t.hostedSessions.claudeSessionId, wanted))
    .all()) {
    if (r.id) add(r.id, null, r.cwd);
  }
  return out;
}

/** What a session's page says of its thread: what it was branched from, and its branches. */
export function threadFacts(
  db: Db,
  sessionId: string,
): { branchOf: ThreadSession | null; branches: ThreadSession[] } {
  const link = parentOf(db, sessionId);
  const branches = branchesOf(db, sessionId);
  const known = named(db, [
    ...(link ? [link.parentId] : []),
    ...branches.map((branch) => branch.sessionId),
  ]);
  return {
    branchOf: link ? (known.get(link.parentId) ?? { id: link.parentId, title: null }) : null,
    branches: branches.flatMap((branch) => known.get(branch.sessionId) ?? []),
  };
}

/** The sessions with the link of those that are branches (HostedSession.parentId and after). */
export function withThreads<S extends HostedSession>(db: Db, sessions: readonly S[]): S[] {
  const ids = sessions.map((s) => s.claudeSessionId).filter((id): id is string => !!id);
  const links = new Map(
    (ids.length === 0
      ? []
      : db
          .select()
          .from(t.sessionLinks)
          .where(and(inArray(t.sessionLinks.sessionId, ids), copied))
          .all()
    ).map((link) => [link.sessionId, link]),
  );
  if (links.size === 0) return [...sessions];
  const known = named(
    db,
    [...links.values()].map((link) => link.parentId),
  );
  return sessions.map((s) => {
    const link = s.claudeSessionId ? links.get(s.claudeSessionId) : undefined;
    if (!link) return s;
    return {
      ...s,
      parentId: link.parentId,
      branchOf: known.get(link.parentId) ?? { id: link.parentId, title: null },
      threadRoot: link.rootId,
      branchedAt: link.createdAt,
    };
  });
}
