// Threads on the Sessions list (docs/sessions.md, "Threads"): a session and those branched from it
// that share its place (a heading's rows, a group's) come as one, the branches folded under the
// session. Which rows head a thread, in which order they come, what is folded, what a stray branch
// says, and the keys kept for a thread folded or opened by hand. Plain data in, plain data out.
import type { HostedSession, RewoundSession, ThreadSession } from '@shared/types';
import { THREADS } from './glossary-terminal';
import { type Ordering, stateOf, type TerminalGroup } from './terminal-list';

/** What decides how threads show, beside the rows themselves. */
export interface ThreadView {
  /** The list's folded keys (TerminalView.collapsed): a thread's own are among them. */
  collapsed: readonly string[];
  order: Ordering;
  /** The open session's record. */
  open: string | null;
  /** While a filter or a search narrows the list, a thread shows what it matched. */
  filtering: boolean;
  /** Whether it was branched since the owner last looked (newBranch). */
  isNew: (branch: HostedSession) => boolean;
}

/** One entry of a place: a session's row, with the branches under it when it heads a thread. */
export interface ThreadRow {
  session: HostedSession;
  /** In the order they were made; a branch's own branches come under the same session. */
  branches: HostedSession[];
  /** The conversations as they were before a rewind, its own and its branches': folded with them. */
  before: readonly RewoundSession[];
  folded: boolean;
  /** What it was branched from, for a branch whose thread is not here (another group, gone). */
  strayOf: ThreadSession | null;
}

// Kept by hand, among the view's folded keys: folded, or open though it would fold by itself.
const foldedKey = (head: string): string => `b:${head}`;
const openKey = (head: string): string => `b+:${head}`;

/** The orders that go by what happened: there a thread comes where its first member would. */
const BY_WHAT_HAPPENED: readonly Ordering[] = ['attention', 'active', 'cache'];

const byClaudeId = (run: readonly HostedSession[]): Map<string, HostedSession> => {
  const out = new Map<string, HostedSession>();
  for (const s of run) {
    if (s.claudeSessionId && !out.has(s.claudeSessionId)) out.set(s.claudeSessionId, s);
  }
  return out;
};

/**
 * The row a branch comes under: the thread's first session, else the furthest session it goes
 * back to that is here too; null when none is (and for a session that is no branch).
 */
function headOf(s: HostedSession, here: ReadonlyMap<string, HostedSession>): HostedSession | null {
  if (!s.parentId) return null;
  const root = s.threadRoot ? here.get(s.threadRoot) : undefined;
  if (root && root.id !== s.id) return root;
  const seen = new Set([s.id]);
  let head: HostedSession | null = null;
  let up = here.get(s.parentId);
  while (up && !seen.has(up.id)) {
    seen.add(up.id);
    head = up;
    up = up.parentId ? here.get(up.parentId) : undefined;
  }
  return head;
}

const madeAt = (s: HostedSession): number => s.branchedAt ?? s.createdAt;

function isFolded(
  head: HostedSession,
  branches: readonly HostedSession[],
  view: ThreadView,
): boolean {
  if (branches.length === 0 && !head.rewoundFrom?.length) return false;
  // What a filter matched shows, also in a thread folded by hand.
  if (view.filtering) return false;
  if (view.collapsed.includes(foldedKey(head.id))) return true;
  if (view.collapsed.includes(openKey(head.id))) return false;
  return ![head, ...branches].some((s) => s.id === view.open) && !branches.some(view.isNew);
}

/** The rows of one place, its threads put together. Without a branch here: the rows as given. */
export function threadRows(run: readonly HostedSession[], view: ThreadView): ThreadRow[] {
  const here = byClaudeId(run);
  const found = new Map(run.map((s) => [s.id, headOf(s, here)]));
  // A head is under nothing itself: links that lead back to each other (a damaged store) hide no row.
  const heads = new Map(
    run.map((s) => {
      const head = found.get(s.id);
      return [s.id, head && !found.get(head.id) ? head : null];
    }),
  );
  const under = new Map<string, HostedSession[]>();
  for (const s of run) {
    const head = heads.get(s.id);
    if (head) under.set(head.id, [...(under.get(head.id) ?? []), s]);
  }
  const byFirst = BY_WHAT_HAPPENED.includes(view.order);
  const out: ThreadRow[] = [];
  const done = new Set<string>();
  for (const s of run) {
    const head = heads.get(s.id) ?? null;
    if (head && !byFirst) continue;
    const session = head ?? s;
    if (done.has(session.id)) continue;
    done.add(session.id);
    const branches = (under.get(session.id) ?? []).sort((a, b) => madeAt(a) - madeAt(b));
    out.push({
      session,
      branches,
      before: [session, ...branches].flatMap((s) => s.rewoundFrom ?? []),
      folded: isFolded(session, branches, view),
      strayOf: session.parentId
        ? (session.branchOf ?? { id: session.parentId, title: null })
        : null,
    });
  }
  return out;
}

/** The ids of a place's rows as shown, top to bottom, those of folded threads left out. */
export const threadIds = (run: readonly HostedSession[], view: ThreadView): string[] =>
  threadRows(run, view).flatMap((row) => [
    row.session.id,
    ...(row.folded ? [] : row.branches.map((s) => s.id)),
  ]);

/** The places of the list: a heading's rows, or its rows in no group and each group's. */
const places = (groups: readonly TerminalGroup[]): (readonly HostedSession[])[] =>
  groups.flatMap((g) =>
    g.folders ? [g.loose ?? [], ...g.folders.map((f) => f.sessions)] : [g.sessions],
  );

const rowsAround = (
  groups: readonly TerminalGroup[],
  id: string,
  view: ThreadView,
): ThreadRow | undefined => {
  const run = places(groups).find((sessions) => sessions.some((s) => s.id === id));
  return run
    ? threadRows(run, view).find(
        (row) => row.session.id === id || row.branches.some((s) => s.id === id),
      )
    : undefined;
};

/** The session whose row a row comes under; itself for one that is under none. */
export const headAround = (
  groups: readonly TerminalGroup[],
  id: string,
  view: ThreadView,
): string => rowsAround(groups, id, view)?.session.id ?? id;

/** The sessions, each head of a thread with the branches under it: a thread moves as one. */
export function withBranches(
  groups: readonly TerminalGroup[],
  sessions: readonly HostedSession[],
  view: ThreadView,
): HostedSession[] {
  const out = new Map<string, HostedSession>();
  for (const s of sessions) {
    out.set(s.id, s);
    const row = rowsAround(groups, s.id, view);
    if (row?.session.id === s.id) for (const branch of row.branches) out.set(branch.id, branch);
  }
  return [...out.values()];
}

/** The view's folded keys with a thread's fold turned over, by hand. */
export function toggleThread(
  collapsed: readonly string[],
  head: string,
  folded: boolean,
): string[] {
  const rest = collapsed.filter((key) => key !== foldedKey(head) && key !== openKey(head));
  return [...rest, folded ? openKey(head) : foldedKey(head)];
}

/**
 * The folded keys with a session's thread no longer folded by hand: its row shows once it is the
 * open one.
 */
export function unfoldAround(
  groups: readonly TerminalGroup[],
  id: string,
  view: ThreadView,
): string[] {
  const head = headAround(groups, id, view);
  return view.collapsed.filter((key) => key !== foldedKey(head));
}

/** What a folded thread's branches ask for: how many need the owner, and how many work. */
export const threadCounts = (
  branches: readonly HostedSession[],
): { needs: number; working: number } => ({
  needs: branches.filter((s) => stateOf(s) === 'needs').length,
  working: branches.filter((s) => stateOf(s) === 'working').length,
});

/**
 * Whether a session was branched since the owner last looked at it: their mark (`seenAt`), its last
 * attach, or since the marks began (`since`).
 */
export const newBranch = (s: HostedSession, seenAt: number | undefined, since: number): boolean =>
  !!s.parentId && (s.branchedAt ?? 0) > Math.max(seenAt ?? 0, s.lastAttachedAt ?? 0, since);

/** A session of the open one's thread, as its bar links to it. */
export interface ThreadLink {
  /** Its Claude session's id. */
  id: string;
  /** Null for a parent Vitrine does not have: it is named, and leads nowhere. */
  title: string | null;
  /** Its record on the Sessions page, where it opens; null: it opens on its own page. */
  hosted: string | null;
  /** What made the branch between the two, when it was not the owner (ThreadSession.by). */
  by?: ThreadSession['by'];
}

/** A group of a thread's sessions, under its words. */
export interface ThreadGroup {
  title: string;
  links: ThreadLink[];
}

/**
 * The open session's thread in groups, as its bar's menu and a phone's sheet list it: what it was
 * branched from, the other branches of that session, its own branches, and its conversations from
 * before a rewind. Empty for a session in no thread.
 */
export function threadGroups(
  current: HostedSession,
  sessions: readonly HostedSession[],
  titleOf: (s: HostedSession) => string,
): ThreadGroup[] {
  const { from, siblings, branches } = threadLinks(current, sessions, titleOf);
  const before = (current.rewoundFrom ?? []).map((was) => ({
    id: was.id,
    title: was.title,
    hosted: null,
  }));
  return [
    { title: from ? fromWords(from) : '', links: from ? [from] : [] },
    { title: THREADS.siblings, links: siblings },
    { title: THREADS.branches, links: branches },
    { title: THREADS.rewoundFrom, links: before },
  ].filter((group) => group.links.length > 0);
}

/** Where a session of the thread opens: here when Vitrine runs it, else on its own page. */
export const threadPath = (link: ThreadLink): string =>
  link.hosted ? `/sessions/${link.hosted}` : `/s/${link.id}`;

/** What comes before the title of the session one was branched from, on its page and in its bar. */
export const fromWords = (from: Pick<ThreadSession, 'by'>): string =>
  from.by === 'wake' ? THREADS.wokenFrom : THREADS.from;

/** Under the row of a branch whose thread is not here: what it came from. */
export const strayWords = (of: ThreadSession): string =>
  of.by === 'wake' ? THREADS.wokenOf(of.title) : THREADS.branchOf(of.title);

/**
 * What the open session's bar says of its thread: what it was branched from, the other branches of
 * that session, and its own branches, among the sessions Vitrine runs, in the order they were made.
 * `titleOf` names a session.
 */
export function threadLinks(
  current: HostedSession,
  sessions: readonly HostedSession[],
  titleOf: (s: HostedSession) => string,
): { from: ThreadLink | null; siblings: ThreadLink[]; branches: ThreadLink[] } {
  const parent = current.parentId
    ? sessions.find((s) => s.claudeSessionId === current.parentId)
    : undefined;
  const from = current.parentId
    ? {
        id: current.parentId,
        title: parent ? titleOf(parent) : (current.branchOf?.title ?? null),
        hosted: parent?.id ?? null,
        ...(current.branchOf?.by ? { by: current.branchOf.by } : {}),
      }
    : null;
  const branchesOf = (id: string | null): ThreadLink[] =>
    sessions
      .filter((s) => id && s.parentId === id && s.id !== current.id)
      .sort((a, b) => madeAt(a) - madeAt(b))
      .map((s) => ({ id: s.claudeSessionId ?? s.id, title: titleOf(s), hosted: s.id }));
  return {
    from,
    siblings: branchesOf(current.parentId ?? null),
    branches: branchesOf(current.claudeSessionId),
  };
}
