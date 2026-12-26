// Threads: a session branched from another (its conversation copied into a session of its own;
// Claude Code says fork) and what it was branched from (docs/sessions.md, "Threads"). One row per
// branch in session_links, by Claude session ids. The first that knows a branch writes it:
// Vitrine's own action, the SessionStart hook on `source: fork`, or the head of its transcript
// (src/core/lineage.ts), read once per session (lineage_reads). A parent Vitrine does not have
// (another machine's, one removed) stays named by its id.

import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { sessionTitle } from '../shared/session-title.ts';
import type { HostedSession, RewoundSession, ThreadSession } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { readLineage } from './lineage.ts';
import * as t from './schema.ts';

/**
 * What the copy is: a branch, one a wake-up of its original's made (`madeByRef`: the wake-up), a
 * rewind (the copy carries on, the original is the version before), a routine's run from a base
 * session, or a session that went on after /clear, which copies nothing and makes no thread.
 */
export type LinkKind = 'branch' | 'wake' | 'rewind' | 'base-run' | 'clear';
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

// ----------------------------------------------------------------------------- rewinds

/** Which sessions a rewind left behind, and which went on in their place. */
interface Rewinds {
  /**
   * The rewinds that led to this session, the newest first, and the session they began from: this
   * one when it was never rewound.
   */
  before: (id: string) => { links: SessionLink[]; first: string };
  /** The session that goes on in this one's place now: itself when none does. */
  now: (id: string) => string;
}

/** Read whole: there are few, and every list of sessions asks. */
function rewinds(db: Db): Rewinds {
  const made = new Map<string, SessionLink>();
  const next = new Map<string, string>();
  for (const link of db
    .select()
    .from(t.sessionLinks)
    .where(eq(t.sessionLinks.kind, 'rewind'))
    .orderBy(asc(t.sessionLinks.createdAt), asc(t.sessionLinks.sessionId))
    .all()) {
    made.set(link.sessionId, link);
    next.set(link.parentId, link.sessionId);
  }
  return {
    before: (id) => {
      const links: SessionLink[] = [];
      const seen = new Set([id]);
      let first = id;
      for (let link = made.get(id); link && !seen.has(link.parentId); link = made.get(first)) {
        links.push(link);
        first = link.parentId;
        seen.add(first);
      }
      return { links, first };
    },
    now: (id) => {
      const seen = new Set([id]);
      let at = id;
      for (let on = next.get(at); on && !seen.has(on); on = next.get(at)) {
        seen.add(on);
        at = on;
      }
      return at;
    },
  };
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

/** A branch its original's own wake-up made says so; any other says nothing. */
const how = (link: SessionLink): Pick<ThreadSession, 'by'> =>
  link.kind === 'wake' ? { by: 'wake' } : {};

/** What a session's page says of its thread: what it was branched from, its branches, its rewinds. */
export function threadFacts(
  db: Db,
  sessionId: string,
): {
  branchOf: ThreadSession | null;
  branches: ThreadSession[];
  rewoundFrom?: RewoundSession[];
  rewoundTo?: RewoundSession;
} {
  const own = parentOf(db, sessionId);
  const link = own?.kind === 'rewind' ? null : own;
  const made = branchesOf(db, sessionId);
  const branches = made.filter((branch) => branch.kind !== 'rewind');
  const on = made.findLast((branch) => branch.kind === 'rewind');
  const before = own?.kind === 'rewind' ? rewinds(db).before(sessionId).links : [];
  const known = named(db, [
    ...(link ? [link.parentId] : []),
    ...(on ? [on.sessionId] : []),
    ...before.map((r) => r.parentId),
    ...branches.map((branch) => branch.sessionId),
  ]);
  const session = (id: string): ThreadSession => known.get(id) ?? { id, title: null };
  return {
    branchOf: link ? { ...session(link.parentId), ...how(link) } : null,
    branches: branches.flatMap((branch) => {
      const is = known.get(branch.sessionId);
      return is ? [{ ...is, ...how(branch) }] : [];
    }),
    ...(before.length > 0
      ? { rewoundFrom: before.map((r) => ({ ...session(r.parentId), at: r.createdAt })) }
      : {}),
    ...(on ? { rewoundTo: { ...session(on.sessionId), at: on.createdAt } } : {}),
  };
}

/**
 * The sessions with the link of those that are branches (HostedSession.parentId and after). One
 * that goes on after a rewind stands in the place of the session it left behind: it is branched
 * from what that one was, and that one's branches are its own.
 */
export function withThreads<S extends HostedSession>(db: Db, sessions: readonly S[]): S[] {
  const ids = sessions.map((s) => s.claudeSessionId).filter((id): id is string => !!id);
  if (ids.length === 0) return [...sessions];
  const rewound = rewinds(db);
  const past = new Map(ids.map((id) => [id, rewound.before(id)]));
  const firsts = [...past.values()].map((p) => p.first);
  const links = new Map(
    db
      .select()
      .from(t.sessionLinks)
      .where(and(inArray(t.sessionLinks.sessionId, firsts), copied))
      .all()
      .map((link) => [link.sessionId, link]),
  );
  const before = [...past.values()].flatMap((p) => p.links.map((link) => link.parentId));
  if (links.size === 0 && before.length === 0) return [...sessions];
  const known = named(db, [
    ...[...links.values()].map((link) => rewound.now(link.parentId)),
    ...before,
  ]);
  const session = (id: string): ThreadSession => known.get(id) ?? { id, title: null };
  return sessions.map((s) => {
    const was = s.claudeSessionId ? past.get(s.claudeSessionId) : undefined;
    if (!was) return s;
    const link = links.get(was.first);
    if (!link && was.links.length === 0) return s;
    const parentId = link ? rewound.now(link.parentId) : null;
    return {
      ...s,
      ...(link && parentId
        ? {
            parentId,
            branchOf: { ...session(parentId), ...how(link) },
            threadRoot: rewound.now(link.rootId),
            branchedAt: link.createdAt,
          }
        : {}),
      ...(was.links.length > 0
        ? { rewoundFrom: was.links.map((r) => ({ ...session(r.parentId), at: r.createdAt })) }
        : {}),
    };
  });
}
