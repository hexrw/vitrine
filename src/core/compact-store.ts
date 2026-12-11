// Self-compaction's records in the store: the reminders the hooks sent a session, and the
// compactions Claude asked for with `vitrine compact` (docs/compaction.md). The Activity panel
// reads both; the detached run (src/cli/compact.ts) moves a request along.
import { statSync } from 'node:fs';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type {
  SelfCompaction,
  SelfCompactRequest,
  SelfCompactState,
  SessionCompactionMark,
  SessionSelfCompact,
} from '../shared/types.ts';
import { type Db, newId } from './db.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { ensureSession } from './store.ts';

export type CompactRequestState = SelfCompactState;

/** Where the compaction is typed: a terminal of the session daemon, a herdr pane, or nowhere. */
export type CompactHost = 'vitrine' | 'herdr' | 'none';

export type CompactRequest = typeof t.compactRequests.$inferSelect & {
  state: CompactRequestState;
  host: CompactHost;
};
export type CompactReminder = typeof t.compactReminders.$inferSelect;

/** States in which a request is still to be carried out. */
export const OPEN_STATES: readonly CompactRequestState[] = ['waiting', 'compacting'];

const KEPT = 20;

/**
 * A write that reads first, in a transaction that takes the write lock at its start: a deferred
 * one would fail at once ("database is locked") when the detached run or another hook wrote
 * between its read and its write, which the busy timeout does not wait out.
 */
const writing = <T>(db: Db, fn: () => T): T => db.sqlite.transaction(fn).immediate();

export function addReminder(
  db: Db,
  sessionId: string,
  r: { tokens: number; autoWindow: number; late: boolean; at?: number; cwd?: string | null },
): void {
  writing(db, () => {
    ensureSession(db, sessionId, { cwd: r.cwd ?? null });
    db.insert(t.compactReminders)
      .values({
        id: newId(),
        sessionId,
        at: r.at ?? Date.now(),
        tokens: Math.round(r.tokens),
        autoWindow: Math.round(r.autoWindow),
        late: r.late,
      })
      .run();
  });
}

/** The session's newest reminders, oldest first. */
export function listReminders(db: Db, sessionId: string, limit = KEPT): CompactReminder[] {
  return db
    .select()
    .from(t.compactReminders)
    .where(eq(t.compactReminders.sessionId, sessionId))
    .orderBy(desc(t.compactReminders.at))
    .limit(limit)
    .all()
    .reverse();
}

export interface NewRequest {
  focus: string;
  continueAfter: boolean;
  handoff: string | null;
  itemId: number | null;
  host: CompactHost;
  target: string | null;
  tokens: number | null;
  cwd?: string | null;
}

/**
 * A new request, unless the session has one still to be carried out: then null and nothing
 * changes (one request at a time, so one compaction never runs twice).
 */
export function createRequest(
  db: Db,
  sessionId: string,
  r: NewRequest,
  now = Date.now(),
): CompactRequest | null {
  return writing(db, () => {
    ensureSession(db, sessionId, { cwd: r.cwd ?? null });
    if (openRequest(db, sessionId)) return null;
    const id = newId();
    db.insert(t.compactRequests)
      .values({
        id,
        sessionId,
        createdAt: now,
        focus: r.focus,
        continueAfter: r.continueAfter,
        handoff: r.handoff,
        itemId: r.itemId,
        host: r.host,
        target: r.target,
        state: r.host === 'none' ? 'asked' : 'waiting',
        tokens: r.tokens,
        updatedAt: now,
      })
      .run();
    return getRequest(db, id);
  });
}

export function getRequest(db: Db, id: string): CompactRequest | null {
  return (
    (db.select().from(t.compactRequests).where(eq(t.compactRequests.id, id)).get() as
      | CompactRequest
      | undefined) ?? null
  );
}

/** The session's request still to be carried out (waiting or compacting), if any. */
export function openRequest(db: Db, sessionId: string): CompactRequest | null {
  return (
    (db
      .select()
      .from(t.compactRequests)
      .where(
        and(
          eq(t.compactRequests.sessionId, sessionId),
          inArray(t.compactRequests.state, [...OPEN_STATES]),
        ),
      )
      .orderBy(desc(t.compactRequests.createdAt))
      .get() as CompactRequest | undefined) ?? null
  );
}

/** The session's newest requests, oldest first. */
export function listRequests(db: Db, sessionId: string, limit = KEPT): CompactRequest[] {
  return (
    db
      .select()
      .from(t.compactRequests)
      .where(eq(t.compactRequests.sessionId, sessionId))
      .orderBy(desc(t.compactRequests.createdAt))
      .limit(limit)
      .all() as CompactRequest[]
  ).reverse();
}

export function updateRequest(
  db: Db,
  id: string,
  patch: Partial<
    Pick<CompactRequest, 'state' | 'reason' | 'pid' | 'sentAt' | 'compactedAt' | 'itemId'>
  >,
  now = Date.now(),
): void {
  db.update(t.compactRequests)
    .set({ ...patch, updatedAt: now })
    .where(eq(t.compactRequests.id, id))
    .run();
}

/** Takes a waiting request for one run: true only for the first caller. */
export function claimRequest(db: Db, id: string, pid: number, now = Date.now()): boolean {
  const done = db
    .update(t.compactRequests)
    .set({ pid, updatedAt: now })
    .where(
      and(
        eq(t.compactRequests.id, id),
        eq(t.compactRequests.state, 'waiting'),
        isNull(t.compactRequests.pid),
      ),
    )
    .returning({ id: t.compactRequests.id })
    .all();
  return done.length === 1;
}

/**
 * Moves a request on only from the state given: false when something else (a cancel, the other
 * end) moved it first.
 */
export function moveRequest(
  db: Db,
  id: string,
  from: CompactRequestState,
  patch: Parameters<typeof updateRequest>[2] & { state: CompactRequestState },
  now = Date.now(),
): boolean {
  const done = db
    .update(t.compactRequests)
    .set({ ...patch, updatedAt: now })
    .where(and(eq(t.compactRequests.id, id), eq(t.compactRequests.state, from)))
    .returning({ id: t.compactRequests.id })
    .all();
  return done.length === 1;
}

/**
 * The handoff the session's newest request made since `since` names, while the file is there
 * and not older than `since`.
 */
export function requestHandoff(
  db: Db,
  sessionId: string,
  since: number,
): { path: string; mtimeMs: number } | null {
  const row = db
    .select({ handoff: t.compactRequests.handoff })
    .from(t.compactRequests)
    .where(and(eq(t.compactRequests.sessionId, sessionId), gte(t.compactRequests.createdAt, since)))
    .orderBy(desc(t.compactRequests.createdAt))
    .get();
  if (!row?.handoff) return null;
  try {
    const st = statSync(row.handoff);
    return st.isFile() && st.mtimeMs >= since ? { path: row.handoff, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/** How far apart the run's record of a compaction and the transcript's may be. */
const SAME_MS = 5_000;
/** How long after a /compact typed by Vitrine its compaction may come. */
const TYPED_WITHIN_MS = 20 * 60_000;
/** How long after Claude asked the person to compact their /compact counts as that request's. */
const ASKED_WITHIN_MS = 12 * 3_600_000;

const between = (at: number | null, from: number, to: number) =>
  at !== null && at >= from - SAME_MS && at <= to + SAME_MS;

/**
 * Who started each compaction the transcript records: Claude Code by itself (automatic), Claude
 * through `vitrine compact` (a request Vitrine typed, whose compaction came then), else someone
 * typing /compact, at Claude's request when an asked-for request with the same focus came first.
 */
export function whoCompacted(
  marks: readonly SessionCompactionMark[],
  requests: readonly SelfCompactRequest[],
): SelfCompaction[] {
  const used = new Set<string>();
  return marks.map((mark) => {
    const base = { ...mark, request: null, handoff: null, itemId: null };
    if (mark.trigger === 'auto') return { ...base, by: 'auto' as const };
    const typed = requests.find(
      (r) =>
        !used.has(r.id) &&
        r.host !== 'none' &&
        r.sentAt !== null &&
        (r.compactedAt !== null
          ? between(mark.at, r.compactedAt, r.compactedAt)
          : between(mark.at, r.sentAt, r.sentAt + TYPED_WITHIN_MS)),
    );
    const asked =
      typed ??
      requests.find(
        (r) =>
          !used.has(r.id) &&
          r.host === 'none' &&
          mark.focus !== null &&
          mark.focus === r.focus &&
          between(mark.at, r.at, r.at + ASKED_WITHIN_MS),
      );
    if (!asked) return { ...base, by: 'person' as const };
    used.add(asked.id);
    return {
      ...base,
      by: typed ? ('claude' as const) : ('person' as const),
      request: asked.id,
      handoff: asked.handoff,
      itemId: asked.itemId,
    };
  });
}

/** What the Activity panel shows of self-compaction for a session (SessionSelfCompact). */
export function selfCompactOf(
  db: Db,
  sessionId: string,
  marks: readonly SessionCompactionMark[],
): SessionSelfCompact {
  const settings = getSettings(db);
  const requests: SelfCompactRequest[] = listRequests(db, sessionId).map((r) => ({
    id: r.id,
    at: r.createdAt,
    focus: r.focus,
    continueAfter: r.continueAfter,
    host: r.host,
    state: r.state,
    reason: r.reason,
    sentAt: r.sentAt,
    compactedAt: r.compactedAt,
    handoff: r.handoff,
    itemId: r.itemId,
  }));
  return {
    on: settings.compactReminders !== false,
    remindAt: settings.compactRemindAt ?? 60,
    reminders: listReminders(db, sessionId).map((r) => ({
      at: r.at,
      tokens: r.tokens,
      window: r.autoWindow,
      late: r.late,
    })),
    requests,
    compactions: whoCompacted(marks, requests),
  };
}
