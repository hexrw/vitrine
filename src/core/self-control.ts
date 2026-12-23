// A session ends itself (docs/sessions.md, "A session ends itself"): `vitrine session sleep` and
// `vitrine session archive`, called by a session Vitrine runs for itself, never act at once; they
// leave an entry in `schedules` (kind 'self', no time of its own), and the server does it once the
// turn that asked has ended (src/server/self-control.ts). Here: the entry, what an archive would
// leave open, and the verdict on each look, as plain rules. A prompt that comes first drops it: the
// owner's newer word wins.
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type {
  HostedSession,
  SelfControlAction,
  SelfControlView,
  SessionStatus,
} from '../shared/types.ts';
import { openRequest } from './compact-store.ts';
import { atomic, type Db, newId } from './db.ts';
import { lifecycleOf } from './hosted.ts';
import type { ScheduleWhy } from './schedule.ts';
import { cancelEntry, cleanNote, openWakes, type ScheduleRow } from './schedule-store.ts';
import * as t from './schema.ts';

export const SELF_KIND = 'self';

/** How long the session must have been idle, and the asking be past, before it is done. */
export const SELF_SETTLE_MS = 3000;

/** Not done this long after the turn ended (the Mac slept, unsent text waited): not done at all. */
export const SELF_LIFE_MS = 3_600_000;

// ------------------------------------------------------------------ the entry

const actionOf = (row: Pick<ScheduleRow, 'action'>): SelfControlAction =>
  row.action === 'archive' ? 'archive' : 'sleep';

/** What the session asked for, as the pages show it. */
export function selfView(row: ScheduleRow): SelfControlView {
  return { id: row.id, action: actionOf(row), why: row.note, at: row.createdAt };
}

/** Asked with --anyway: open questions do not stop the archive. */
export function askedAnyway(row: Pick<ScheduleRow, 'payload'>): boolean {
  try {
    const raw: unknown = row.payload ? JSON.parse(row.payload) : null;
    return !!raw && typeof raw === 'object' && (raw as { anyway?: unknown }).anyway === true;
  } catch {
    return false;
  }
}

export interface SelfAsk {
  action: SelfControlAction;
  hostedId: string;
  sessionId: string;
  why: string | null;
  anyway?: boolean;
}

/** Keeps what the session asked for, in place of what it had asked before. */
export function askSelf(db: Db, ask: SelfAsk, now = Date.now()): ScheduleRow {
  const row = {
    id: newId(),
    kind: SELF_KIND,
    action: ask.action,
    payload: ask.anyway ? JSON.stringify({ anyway: true }) : null,
    targetKind: 'hosted',
    targetId: ask.hostedId,
    sessionId: ask.sessionId,
    ruleKind: 'once',
    rule: String(now),
    tz: null,
    followMacTz: 0,
    // No time of its own: the clock never delivers it, the end of the turn does.
    nextAt: null,
    lastAt: null,
    state: 'active',
    why: null,
    missed: 'skip',
    lateMs: 0,
    note: ask.why ? cleanNote(ask.why) || null : null,
    chain: 0,
    condition: null,
    machine: '',
    createdBy: 'session',
    createdByRef: ask.sessionId,
    createdVia: 'command',
    createdAt: now,
    updatedAt: now,
    cancelledAt: null,
    cancelledBy: null,
  } satisfies ScheduleRow;
  return atomic(db, () => {
    for (const old of openSelf(db, [ask.hostedId])) cancelEntry(db, old.id, 'session', 'session');
    db.insert(t.schedules).values(row).run();
    return row;
  });
}

/** What these hosted sessions (null: all) asked for and still wait on. */
export function openSelf(db: Db, hostedIds: readonly string[] | null): ScheduleRow[] {
  if (hostedIds !== null && hostedIds.length === 0) return [];
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.kind, SELF_KIND),
        eq(t.schedules.state, 'active'),
        hostedIds === null ? undefined : inArray(t.schedules.targetId, [...hostedIds]),
      ),
    )
    .orderBy(desc(t.schedules.createdAt))
    .all();
}

/** The same for a Claude session: the one entry it has, or null. */
export function openSelfOf(db: Db, sessionId: string): ScheduleRow | null {
  return latestSelf(db, sessionId, 5).find((r) => r.state === 'active') ?? null;
}

/** The latest a Claude session asked for, newest first, whatever became of it. */
export function latestSelf(db: Db, sessionId: string, limit = 1): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(and(eq(t.schedules.kind, SELF_KIND), eq(t.schedules.sessionId, sessionId)))
    .orderBy(desc(t.schedules.createdAt))
    .limit(limit)
    .all();
}

/** Drops what a Claude session asked for; the dropped entry, or null when it had none. */
export function dropSelf(
  db: Db,
  sessionId: string,
  by: 'session' | 'owner' | 'vitrine',
  why: ScheduleWhy,
  now = Date.now(),
): ScheduleRow | null {
  const entry = openSelfOf(db, sessionId);
  return entry && cancelEntry(db, entry.id, by, why, now) ? entry : null;
}

/**
 * A prompt that drops what the session asked for: the owner's, or any other that starts new work.
 * Not a /compact (Vitrine types it for a session that asked to be compacted) and not what Claude
 * Code writes itself when a background task ends.
 */
export function dropsSelf(prompt: string): boolean {
  const text = prompt.trim();
  return text !== '' && !/^<task-notification\b/.test(text) && !/^\/compact\b/.test(text);
}

// ------------------------------------------------------------------ what stays open

export interface SelfLeftOpen {
  /** Open questions for the owner, by short name (q1) and text. */
  questions: { ref: string; text: string }[];
  /** Open action items for the owner: archiving closes them, which is said and refuses nothing. */
  actions: number;
  wakeUps: number;
  compaction: boolean;
}

/** What archiving this session now would cut off. */
export function selfLeftOpen(db: Db, sessionId: string, hostedId: string): SelfLeftOpen {
  const records = db
    .select({
      kind: t.workRecords.kind,
      position: t.workRecords.position,
      text: t.workRecords.text,
    })
    .from(t.workRecords)
    .where(
      and(
        eq(t.workRecords.sessionId, sessionId),
        inArray(t.workRecords.kind, ['question', 'action']),
        isNull(t.workRecords.closedAt),
      ),
    )
    .orderBy(t.workRecords.position)
    .all();
  return {
    questions: records
      .filter((r) => r.kind === 'question')
      .map((r) => ({ ref: `q${r.position}`, text: r.text })),
    actions: records.filter((r) => r.kind === 'action').length,
    wakeUps: openWakes(db, [hostedId]).length,
    compaction: openRequest(db, sessionId) !== null,
  };
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/**
 * Why a session is not archived now, a sentence for each thing in the way with the command that
 * clears it; empty when nothing is. `anyway` passes the open questions, nothing else.
 */
export function archiveBlocks(open: SelfLeftOpen, anyway: boolean): string[] {
  const out: string[] = [];
  const first = open.questions[0];
  if (first && !anyway) {
    const n = open.questions.length;
    out.push(
      `${n === 1 ? 'a question waits' : `${n} questions wait`} for the owner ` +
        `(${first.ref} "${clip(first.text, 80)}"${
          n > 1
            ? `, ${open.questions
                .slice(1, 4)
                .map((q) => q.ref)
                .join(', ')}`
            : ''
        }): ` +
        `settle it (vitrine mark ${first.ref} answered --answer "..." or vitrine mark ${first.ref} dropped), ` +
        'or add --anyway after the --why, which drops it',
    );
  }
  if (open.wakeUps > 0) {
    out.push(
      `${open.wakeUps === 1 ? 'a wake-up is' : `${open.wakeUps} wake-ups are`} pending: ` +
        'vitrine wake --cancel all takes them back, or vitrine session sleep keeps them',
    );
  }
  if (open.compaction) {
    out.push('a compaction is scheduled: vitrine compact --cancel takes it back');
  }
  return out;
}

// ------------------------------------------------------------------ the verdict

export interface SelfFacts {
  action: SelfControlAction;
  askedAt: number;
  running: boolean;
  archived: boolean;
  /** Claude's own status, and when it last changed (null: not known). */
  status: SessionStatus | null;
  statusAt: number | null;
  /** The last prompt sent through the daemon, a /compact Vitrine typed left out. */
  promptedAt: number | null;
  /** When something last went into its terminal: keys, but mouse and focus reports too. */
  inputAt: number | null;
  /** A compaction of it waits or runs. */
  compacting: boolean;
  /** Text typed in its box and not sent; undefined: not looked at yet. */
  draft: string | null | undefined;
}

/**
 * now: do it; wait: look again at the next tick; read: everything else says now, so read its box;
 * done: there is nothing left to do (it sleeps, or is archived, already); drop: a prompt came first;
 * late: its turn ended too long ago, and ending it now would come as a surprise.
 */
export type SelfVerdict = 'now' | 'wait' | 'read' | 'done' | 'drop' | 'late';

export function selfVerdict(f: SelfFacts, now: number): SelfVerdict {
  if (f.archived) return 'done';
  if (!f.running) {
    if (f.action === 'sleep') return 'done';
    return now - f.askedAt > SELF_LIFE_MS ? 'late' : 'now';
  }
  if ((f.promptedAt ?? 0) > f.askedAt) return 'drop';
  // Typed in its terminal with no hook to say so: it was idle since it asked, and works again
  // after something went in. Input alone is not enough: a mouse wheel is input too.
  if (
    f.status === 'busy' &&
    (f.statusAt ?? 0) > f.askedAt &&
    (f.inputAt ?? 0) > f.askedAt &&
    !f.compacting
  ) {
    return 'drop';
  }
  if (f.status !== 'idle') return 'wait';
  const idleFor = now - Math.max(f.statusAt ?? 0, f.askedAt);
  if (idleFor > SELF_LIFE_MS) return 'late';
  if (f.compacting || idleFor < SELF_SETTLE_MS) return 'wait';
  if (f.draft === undefined) return 'read';
  return f.draft ? 'wait' : 'now';
}

// ------------------------------------------------------------------ the reasons

/**
 * Puts back the two reasons a session gives itself (it slept because it asked to, it archived
 * itself) in the answers of a daemon started before they existed, which reads the same records but
 * leaves out a reason it does not know.
 */
export function withSelfReasons<S extends HostedSession>(db: Db, sessions: S[]): S[] {
  const rows = db
    .select()
    .from(t.hostedSessions)
    .where(or(eq(t.hostedSessions.sleptWhy, 'asked'), eq(t.hostedSessions.archivedWhy, 'self')))
    .all();
  if (rows.length === 0) return sessions;
  const byId = new Map(rows.map((r) => [r.id, lifecycleOf(r)]));
  return sessions.map((s) => {
    const own = byId.get(s.id);
    return own ? { ...s, sleptWhy: own.sleptWhy, archivedWhy: own.archivedWhy } : s;
  });
}
