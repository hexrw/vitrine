// What waits on the owner across sessions: open action items and open questions. Here they
// are listed for the To do page, closed in bulk, found by their key, expired once nobody
// changed them for the owner's `todoExpiryDays`, and purged once closed for the trash's
// retention. The hooks read what changed for a session from here too.
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { pausedItself } from '../shared/routine-check.ts';
import { clockText } from '../shared/time-format.ts';
import type {
  ActionRecord,
  AnswerFixed,
  AnswerGone,
  HostedState,
  LongCharterPart,
  QuestionRecord,
  RecordAuthor,
  SessionStatus,
  TodoAutomation,
  TodoBlocker,
  TodoCounts,
  TodoItem,
  TodoResponse,
  TodoSession,
  TodoView,
  WorkRecord,
} from '../shared/types.ts';
import { heldWords } from './after-sleep.ts';
import { carryOnPayload, getCarryOn, heldCarryOns } from './after-sleep-store.ts';
import { goneSessions, isHeld, undeliveredAnswers, waitingCounts } from './answers.ts';
import { allOpenBlockers } from './blocked.ts';
import { FRESH_WINDOW_MS, sessionCaches } from './cache.ts';
import { refOf } from './card.ts';
import { answerFixed } from './changed-answers.ts';
import { atomic, type Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { getHosted } from './hosted.ts';
import { memoryName, openProposals } from './long/memory.ts';
import { shareProposals } from './long/share.ts';
import { notShown } from './moves.ts';
import {
  createRecord,
  findByKey,
  getRecord,
  RecordError,
  updateRecord,
  versionCounts,
  type WriteOptions,
  wentOnAt,
} from './records.ts';
import { clip } from './redact.ts';
import { createReminder, dueReminders, timePrefs } from './reminders.ts';
import {
  entryPayload,
  getRoutine,
  getRoutineRun,
  listRoutines,
  newestRun,
  type RoutineRow,
  routineEntries,
  runsOf,
  updateRoutineRun,
  whenWords,
} from './routines.ts';
import { wakeHeldWords } from './schedule.ts';
import { cancelEntry, openWakes, type ScheduleRow, wakePayload } from './schedule-store.ts';
import * as t from './schema.ts';
import { readLive } from './sessions.ts';
import { getSettings } from './settings.ts';
import { getSession } from './store.ts';
import { todoImprovements } from './suggestion-decide.ts';
import {
  endPutOff,
  LATER_GRACE_MS,
  LATER_VIA,
  movePutOff,
  type PutOff,
  putOffs,
} from './todo-later.ts';

export const DAY_MS = 86_400_000;
/** The kinds the To do list holds. */
export const TODO_KINDS = ['action', 'question'] as const;
/** An open item untouched this long is called stale (`vitrine action sweep`, session start). */
export const STALE_MS = 7 * DAY_MS;
/** How long before it expires an item's session is told so. */
export const EXPIRY_WARNING_MS = 3 * DAY_MS;

export type TodoRecord = ActionRecord | QuestionRecord;

const isTodo = (r: WorkRecord | null): r is TodoRecord =>
  r !== null && (r.kind === 'action' || r.kind === 'question');

const STATUSES: readonly SessionStatus[] = ['busy', 'waiting', 'idle', 'ended'];
const HOSTED_STATES: readonly HostedState[] = ['running', 'exited', 'sleeping'];

export interface TodoTimes {
  expiryDays: number;
  retentionDays: number;
}

export function todoTimes(db: Db): TodoTimes {
  const settings = getSettings(db);
  return {
    expiryDays: settings.todoExpiryDays ?? 30,
    retentionDays: settings.trashRetentionDays,
  };
}

/** When an open item expires unless changed: one put off (`off`) not before it was back a while. */
export function expiresAt(r: WorkRecord, times: TodoTimes, off?: PutOff | null): number {
  const at = r.updatedAt + times.expiryDays * DAY_MS;
  return off ? Math.max(at, (off.until ?? off.endedAt ?? 0) + LATER_GRACE_MS) : at;
}

/** When a closed item goes for good: closed actions and expired questions; null for the rest. */
export function purgeAt(r: WorkRecord, times: TodoTimes): number | null {
  if (r.closedAt === null) return null;
  if (r.kind === 'action' || (r.kind === 'question' && r.state === 'expired')) {
    return r.closedAt + times.retentionDays * DAY_MS;
  }
  return null;
}

/** Records by id, in the given order, To do kinds only. */
function todoRecords(db: Db, ids: string[]): TodoRecord[] {
  return ids.map((id) => getRecord(db, id)).filter(isTodo);
}

/**
 * The sessions of To do items, with what answering them needs: the hosted session that runs
 * each (its state, whether its Claude session runs elsewhere), its prompt cache, and the
 * answers waiting for its next prompt.
 */
export function sessionsOf(db: Db, ids: string[], now = Date.now()): Map<string, TodoSession> {
  const out = new Map<string, TodoSession>();
  if (ids.length === 0) return out;
  const rows = db
    .select({
      id: t.sessions.id,
      name: t.sessions.name,
      summary: t.sessions.summary,
      status: t.sessions.status,
      project: t.sessions.project,
      projectId: t.sessions.projectId,
      ticket: t.sessions.ticket,
      updatedAt: t.sessions.updatedAt,
      archived: t.sessions.archived,
    })
    .from(t.sessions)
    .where(inArray(t.sessions.id, ids))
    .all();
  const tickets = new Map(
    db
      .select({ sessionId: t.sessionWorkItems.sessionId, id: t.sessionWorkItems.workItemId })
      .from(t.sessionWorkItems)
      .where(and(inArray(t.sessionWorkItems.sessionId, ids), eq(t.sessionWorkItems.main, true)))
      .all()
      .map((r) => [r.sessionId, r.id]),
  );
  const projectNames = new Map(
    db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .all()
      .map((p) => [p.id, p.name]),
  );
  const given = givenTitles(db, ids);
  // The newest hosted session that runs it (the Sessions page), read only.
  const hosted = new Map<string, { id: string; state: string; archivedAt: number | null }>();
  for (const h of db
    .select({
      id: t.hostedSessions.id,
      claude: t.hostedSessions.claudeSessionId,
      state: t.hostedSessions.state,
      archivedAt: t.hostedSessions.archivedAt,
    })
    .from(t.hostedSessions)
    .where(inArray(t.hostedSessions.claudeSessionId, ids))
    .orderBy(t.hostedSessions.updatedAt)
    .all()) {
    if (h.claude) hosted.set(h.claude, { id: h.id, state: h.state, archivedAt: h.archivedAt });
  }
  const live = readLive();
  // Caches: brought up to date from the transcripts of what runs or ran lately.
  const caches = sessionCaches(
    db,
    ids,
    rows
      .filter((r) => live.has(r.id) || (r.updatedAt ?? 0) > now - FRESH_WINDOW_MS)
      .map((r) => r.id),
    now,
  );
  const waiting = waitingCounts(db, ids);
  for (const r of rows) {
    const h = hosted.get(r.id);
    const hostedState = HOSTED_STATES.find((s) => s === h?.state) ?? null;
    out.set(r.id, {
      id: r.id,
      name: r.name,
      givenTitle: given.get(r.id) ?? null,
      summary: r.summary,
      status: STATUSES.find((s) => s === r.status) ?? 'ended',
      project: (r.projectId && projectNames.get(r.projectId)) ?? r.project,
      projectId: r.projectId,
      ticket: r.ticket,
      workItemId: tickets.get(r.id) ?? null,
      hostedId: h?.id ?? null,
      hostedState,
      liveElsewhere: hostedState !== null && hostedState !== 'running' && live.has(r.id),
      cache: caches.get(r.id) ?? null,
      answersWaiting: waiting.get(r.id) ?? 0,
      archived: r.archived !== 0 || (h?.archivedAt ?? null) !== null,
    });
  }
  return out;
}

/** The To do list: open items, or those closed within the trash's retention; newest change first. */
export function listTodo(db: Db, view: TodoView, now = Date.now()): TodoResponse {
  const times = todoTimes(db);
  const kinds = inArray(t.workRecords.kind, [...TODO_KINDS]);
  const where =
    view === 'open'
      ? and(kinds, isNull(t.workRecords.closedAt))
      : and(
          kinds,
          isNotNull(t.workRecords.closedAt),
          gte(t.workRecords.closedAt, now - times.retentionDays * DAY_MS),
        );
  // What a session that has moved to another computer left open is done there.
  const elsewhere: ReadonlySet<string> = view === 'open' ? notShown(db) : new Set();
  const ids = db
    .select({ id: t.workRecords.id, session: t.workRecords.sessionId })
    .from(t.workRecords)
    .where(where)
    .orderBy(desc(t.workRecords.updatedAt), desc(t.workRecords.id))
    .all()
    .filter((r) => !elsewhere.has(r.session))
    .map((r) => r.id);
  const records = todoRecords(db, ids);
  const undelivered =
    view === 'open' ? undeliveredAnswers(db).filter((q) => !elsewhere.has(q.sessionId)) : [];
  // An answer for a session that is gone waits for no prompt: apart, not on its way.
  const gone = goneSessions(
    db,
    undelivered.map((q) => q.sessionId),
  );
  const waiting = undelivered.filter((q) => !gone.has(q.sessionId));
  const waitingGone = todoItems(
    db,
    undelivered.filter((q) => gone.has(q.sessionId)),
    times,
    now,
  ).map((item) => ({ ...item, session: { ...item.session, gone: gone.get(item.session.id) } }));
  const all = todoItems(db, records, times, now);
  // An open question whose session's folder is gone: its answer reaches nobody, which its card says.
  const lost =
    view === 'open'
      ? goneSessions(
          db,
          records.filter((r) => r.kind === 'question').map((r) => r.sessionId),
        )
      : new Map<string, AnswerGone>();
  for (const { session, record } of all) {
    if (record.kind === 'question' && lost.get(session.id) === 'folder') session.gone = 'folder';
  }
  // An answered question says whether its answer can still be changed.
  const fixedOf = new Map<string, AnswerFixed | null>();
  const listed =
    view === 'open'
      ? all.filter((i) => i.laterUntil == null)
      : all.map((i) =>
          i.record.kind === 'question' && i.record.state === 'answered'
            ? { ...i, fixed: answerFixed(db, i.record, fixedOf) }
            : i,
        );
  return {
    view,
    items: listed,
    ...(view === 'open'
      ? {
          later: all
            .filter((i) => i.laterUntil != null)
            .sort((a, b) => (a.laterUntil ?? 0) - (b.laterUntil ?? 0)),
          waiting: todoItems(db, waiting, times, now),
          waitingGone,
          reminders: dueReminders(db),
          improvements: todoImprovements(db),
          automation: automationWaiting(db, now),
          blockers: todoBlockers(db, now),
        }
      : {}),
    ...times,
    now,
  };
}

/** What sessions cannot go on without, the one hit last first; not those archived or elsewhere. */
export function todoBlockers(db: Db, now = Date.now()): TodoBlocker[] {
  const open = allOpenBlockers(db);
  if (open.length === 0) return [];
  const elsewhere = notShown(db);
  const sessions = sessionsOf(db, [...new Set(open.map((b) => b.sessionId))], now);
  return open.flatMap((blocker) => {
    const session = sessions.get(blocker.sessionId);
    return session && !session.archived && !elsewhere.has(session.id) ? [{ blocker, session }] : [];
  });
}

// ------------------------------------------------------------------ what Vitrine does by itself

/** How long a routine's missed run asks for a Run now, from when it was found missed. */
export const MISSED_SHOWN_MS = 3 * DAY_MS;
/** How much of a wake-up's note its row shows. */
const NOTE_SHOWN = 200;

/**
 * What a routine waits on the owner for: a proposal to accept; one paused by its failures; its
 * newest run missed, while no Run now of it is on its way. Null for one that waits for nothing.
 */
function routineWaiting(
  db: Db,
  r: RoutineRow,
  prefs: ReturnType<typeof timePrefs>,
  now: number,
): TodoAutomation | null {
  const of = { title: r.name, routineId: r.id };
  if (r.state === 'proposed') {
    const by = r.createdBy === 'session' ? 'A session' : 'The helper';
    return {
      ...of,
      key: `proposed:${r.id}`,
      kind: 'proposed',
      why: `${whenWords(r, prefs, now)}, in ${r.cwd}. ${by} proposed it.`,
      at: r.createdAt,
      ...(r.createdBy === 'session' && r.createdByRef ? { sessionId: r.createdByRef } : {}),
    };
  }
  if (r.state === 'paused' && pausedItself(r.pausedWhy)) {
    const last = runsOf(db, r.id, 10).find((x) => x.outcome === 'failed' || x.outcome === 'limit');
    return {
      ...of,
      key: `paused:${r.id}`,
      kind: 'paused',
      why: last?.why ?? 'Its last runs failed.',
      at: r.pausedAt ?? r.updatedAt,
      ...(last ? { runId: last.id } : {}),
    };
  }
  if (r.state !== 'active') return null;
  const last = newestRun(db, r.id, now);
  if (last?.outcome !== 'missed' || now - (last.endedAt ?? last.dueAt) >= MISSED_SHOWN_MS) {
    return null;
  }
  if (routineEntries(db, r.id, ['active']).some((e) => entryPayload(e).trigger === 'now')) {
    return null;
  }
  return {
    ...of,
    key: `missed:${last.id}`,
    kind: 'missed',
    why: last.why ?? '',
    at: last.dueAt,
    runId: last.id,
  };
}

/** What a proposed text of a charter is, before it (src/core/long/memory.ts). */
const PROPOSED: Readonly<Record<LongCharterPart, string>> = {
  words: 'Your words, for its charter',
  purpose: 'What it is for',
  bounds: 'Its bounds',
  idle: 'When nothing is left',
};

/** The changes long-living sessions proposed for their charters. */
function charterWaiting(db: Db): TodoAutomation[] {
  const elsewhere = notShown(db);
  return openProposals(db).flatMap(({ memory, text }): TodoAutomation[] => {
    const { sessionId, hostedId } = memory;
    if (!sessionId || elsewhere.has(sessionId)) return [];
    const title =
      (hostedId ? getHosted(db, hostedId)?.title : null) ?? getSession(db, sessionId)?.name;
    return [
      {
        key: `charter:${text.id}`,
        kind: 'charter',
        title: title ?? 'A session',
        why: `${PROPOSED[text.part]}: “${clip(text.text, NOTE_SHOWN)}”`,
        at: text.at,
        textId: text.id,
        sessionId,
        ...(hostedId ? { hostedId } : {}),
      },
    ];
  });
}

/** The lessons that could be shared with the other sessions of their project. */
function lessonsWaiting(db: Db): TodoAutomation[] {
  const elsewhere = notShown(db);
  return shareProposals(db).flatMap(({ memory, row, why }): TodoAutomation[] => {
    const { sessionId, hostedId, routineId } = memory;
    const memoryOf = routineId ?? sessionId;
    if (!memoryOf || (sessionId && elsewhere.has(sessionId))) return [];
    return [
      {
        key: `lesson:${row.id}`,
        kind: 'lesson',
        title: memoryName(db, memory.id) ?? 'A session',
        why: `“${clip(row.rule, NOTE_SHOWN)}”${why ? ` ${why}` : ''}`,
        at: row.updatedAt,
        lessonId: row.id,
        memoryOf,
        ...(routineId ? { routineId } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(hostedId ? { hostedId } : {}),
      },
    ];
  });
}

/**
 * What Vitrine does by itself and that waits for the owner, newest first: routines
 * (routineWaiting), wake-ups held, carry-ons held, proposals for a charter and lessons to share. Read from what is stored; each leaves once it
 * is acted on, here, on its own page or from the command.
 */
export function automationWaiting(db: Db, now = Date.now()): TodoAutomation[] {
  const prefs = timePrefs(getSettings(db));
  const held = (entry: ScheduleRow) => ({
    title:
      (entry.targetId ? getHosted(db, entry.targetId)?.title : null) ??
      (entry.sessionId ? getSession(db, entry.sessionId)?.name : null) ??
      'A session',
    at: entry.updatedAt,
    scheduleId: entry.id,
    ...(entry.targetId ? { hostedId: entry.targetId } : {}),
    ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
  });
  const wakes = openWakes(db, null).filter((e) => e.state === 'held' && e.action === 'wake');
  return [
    ...listRoutines(db).flatMap((r) => routineWaiting(db, r, prefs, now) ?? []),
    ...wakes.map((e): TodoAutomation => {
      const why = wakeHeldWords(e.why, wakePayload(e).as === 'branch');
      const note = e.note ? `Its note: ${clip(e.note, NOTE_SHOWN)}` : '';
      return {
        ...held(e),
        key: `wake-held:${e.id}`,
        kind: 'wake-held',
        why: [why, note].filter(Boolean).join(' '),
      };
    }),
    ...heldCarryOns(db).map((e): TodoAutomation => {
      const p = carryOnPayload(e);
      const facts = { stoppedAt: p.stopAt, tokens: p.tokens, coldUsd: p.coldUsd };
      return {
        ...held(e),
        key: `carry-on:${e.id}`,
        kind: 'carry-on',
        why: heldWords(e.why, facts, (ms) => clockText(ms, prefs)),
      };
    }),
    ...charterWaiting(db),
    ...lessonsWaiting(db),
  ].sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
}

/**
 * The owner's Leave it, by the entry's key: a missed run becomes skipped, a held carry-on is
 * cancelled. False when nothing of that key waits, and for a kind whose own acts end it (Decline,
 * Resume, a wake-up's Cancel, a proposal's Drop).
 */
export function leaveAutomation(db: Db, key: string, now = Date.now()): boolean {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  return atomic(db, () => {
    if (kind === 'missed') {
      const run = getRoutineRun(db, id);
      const state = run ? getRoutine(db, run.routineId)?.state : null;
      if (run?.outcome !== 'missed' || state === 'deleted' || state === 'dismissed') return false;
      updateRoutineRun(db, id, { outcome: 'skipped', why: 'you left it' });
      return true;
    }
    if (kind === 'carry-on' && getCarryOn(db, id)?.state === 'held') {
      return cancelEntry(db, id, 'owner', 'owner', now);
    }
    return false;
  });
}

/** How many of each the open view lists beside the sessions' own items (BoardResponse.todo). */
export function todoCounts(db: Db, now = Date.now()): TodoCounts {
  // Those of a session that has moved to another computer are not among the open ones either.
  const elsewhere = notShown(db);
  // Taken from the open ones that hold a session up, so one it went on without is not among them.
  const quiet = wentOnIds(db);
  return {
    reminders: dueReminders(db).length,
    automation: automationWaiting(db, now).length,
    improvements: todoImprovements(db).length,
    blockers: todoBlockers(db, now).length,
    later: [...putOffs(db)].filter(
      ([id, off]) => off.until !== null && !elsewhere.has(off.sessionId) && !quiet.has(id),
    ).length,
  };
}

/** The open questions their sessions went on without. */
function wentOnIds(db: Db): Set<string> {
  return new Set(
    db
      .select({ id: t.workRecords.id })
      .from(t.workRecords)
      .where(
        and(
          eq(t.workRecords.kind, 'question'),
          isNull(t.workRecords.closedAt),
          isNotNull(wentOnAt),
        ),
      )
      .all()
      .map((r) => r.id),
  );
}

/** Records as To do items, with their sessions; records of sessions the board lacks are left out. */
export function todoItems(
  db: Db,
  records: readonly TodoRecord[],
  times = todoTimes(db),
  now = Date.now(),
): TodoItem[] {
  const sessions = sessionsOf(db, [...new Set(records.map((r) => r.sessionId))], now);
  const versions = versionCounts(
    db,
    records.map((r) => r.id),
  );
  const offs = putOffs(db);
  return records.flatMap((record): TodoItem[] => {
    const session = sessions.get(record.sessionId);
    if (!session) return [];
    const off = offs.get(record.id);
    // Back since then, until somebody changes it.
    const back = off?.backAt != null && off.backAt >= record.updatedAt ? off.backAt : null;
    return [
      {
        record,
        ref: refOf(record),
        versions: versions.get(record.id) ?? 1,
        session,
        expiresAt: record.closedAt === null ? expiresAt(record, times, off) : null,
        purgeAt: purgeAt(record, times),
        ...(off?.until != null ? { laterUntil: off.until } : {}),
        ...(back !== null ? { backAt: back } : {}),
      },
    ];
  });
}

/** The closing state a To do verb means for a kind: a question is answered, not done. */
export function closingState(kind: TodoRecord['kind'], verb: 'done' | 'dropped'): string {
  return kind === 'question' && verb === 'done' ? 'answered' : verb;
}

export interface Closed {
  closed: number;
  /** The items this closed, for Undo (reopenTodo); one already closed is not among them. */
  ids: string[];
  /** The sessions whose records changed. */
  sessions: string[];
}

/** Closes open To do items by id; ids of anything else are skipped. */
export function closeTodo(
  db: Db,
  ids: readonly string[],
  verb: 'done' | 'dropped',
  by: RecordAuthor,
  options: WriteOptions = {},
): Closed {
  return atomic(db, () => {
    const sessions = new Set<string>();
    const closed: string[] = [];
    for (const record of todoRecords(db, [...new Set(ids)])) {
      if (record.closedAt !== null) continue;
      updateRecord(db, record.id, { state: closingState(record.kind, verb) }, by, options);
      sessions.add(record.sessionId);
      closed.push(record.id);
    }
    return { closed: closed.length, ids: closed, sessions: [...sessions] };
  });
}

export interface Reopened {
  reopened: number;
  /** The items this opened again; those open already and ids of anything else are not among them. */
  ids: string[];
  /** The sessions whose records changed. */
  sessions: string[];
}

/** Opens closed To do items again as the owner, all or none: the Undo of a close, one or many. */
export function reopenTodo(db: Db, ids: readonly string[], options: WriteOptions = {}): Reopened {
  return atomic(db, () => {
    const sessions = new Set<string>();
    const reopened: string[] = [];
    for (const record of todoRecords(db, [...new Set(ids)])) {
      if (record.closedAt === null) continue;
      updateRecord(db, record.id, { state: 'open' }, 'owner', options);
      sessions.add(record.sessionId);
      reopened.push(record.id);
    }
    return { reopened: reopened.length, ids: reopened, sessions: [...sessions] };
  });
}

export interface Moved {
  /** The items this moved; the others were skipped. */
  ids: string[];
  /** Their sessions. */
  sessions: string[];
}

/**
 * Puts open items off until a time, or gives those that are away another one: each is on the list
 * again when its reminder fires. Skipped: closed ones, and a question a call waits on now, whose
 * session stands still.
 */
export function putOffTodo(db: Db, ids: readonly string[], until: number, now = Date.now()): Moved {
  return atomic(db, () => {
    const offs = putOffs(db);
    const moved = todoRecords(db, [...new Set(ids)]).filter(
      (r) => r.closedAt === null && !isHeld(db, r.id, now),
    );
    for (const { id } of moved) {
      const off = offs.get(id);
      if (off?.until != null) movePutOff(db, off, until, now);
      else {
        // Its title says nothing of the item: a session removed for good leaves this row behind.
        createReminder(
          db,
          {
            kind: 'reminder',
            title: 'A To do item, put off',
            at: until,
            todoId: id,
            createdBy: 'owner',
            createdVia: LATER_VIA,
          },
          now,
        );
      }
    }
    return { ids: moved.map((r) => r.id), sessions: [...new Set(moved.map((r) => r.sessionId))] };
  });
}

/** Brings items that are away back now, as the owner. */
export function bringBackTodo(db: Db, ids: readonly string[], now = Date.now()): Moved {
  return atomic(db, () => {
    const back = todoRecords(db, endPutOff(db, [...new Set(ids)], 'owner', now));
    return { ids: back.map((r) => r.id), sessions: [...new Set(back.map((r) => r.sessionId))] };
  });
}

/** Drops every open item nobody changed in the last `days` days, as the owner; not those away. */
export function closeOlder(db: Db, days: number, now = Date.now()): Closed {
  const ids = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        inArray(t.workRecords.kind, [...TODO_KINDS]),
        isNull(t.workRecords.closedAt),
        lt(t.workRecords.updatedAt, now - days * DAY_MS),
      ),
    )
    .all()
    .map((r) => r.id);
  const offs = putOffs(db);
  const listed = ids.filter((id) => offs.get(id)?.until == null);
  return closeTodo(db, listed, 'dropped', 'owner', { now });
}

export interface Swept {
  /** Items that expired now. */
  expired: TodoRecord[];
  /** Records deleted for good. */
  purged: number;
  /** Sessions whose records changed. */
  sessions: string[];
}

/**
 * The cleanup: open items nobody changed for `todoExpiryDays` expire (written by Vitrine, a
 * version like any change), but for those put off, or back for less than LATER_GRACE_MS;
 * closed action items and expired questions go for good once
 * closed longer than the trash's retention. Records of fact (decisions, checks, what the
 * owner did, changes outside version control) are never touched.
 */
export function sweepTodo(db: Db, now = Date.now()): Swept {
  const times = todoTimes(db);
  return atomic(db, () => {
    const stale = db
      .select({ id: t.workRecords.id })
      .from(t.workRecords)
      .where(
        and(
          inArray(t.workRecords.kind, [...TODO_KINDS]),
          isNull(t.workRecords.closedAt),
          lt(t.workRecords.updatedAt, now - times.expiryDays * DAY_MS),
        ),
      )
      .all()
      .map((r) => r.id);
    const offs = putOffs(db);
    const kept = (off?: PutOff) =>
      off !== undefined && (off.endedAt === null || off.endedAt + LATER_GRACE_MS > now);
    const expired = stale
      .filter((id) => !kept(offs.get(id)))
      .map((id) => updateRecord(db, id, { state: 'expired' }, 'system', { now }))
      .filter(isTodo);
    const cutoff = now - times.retentionDays * DAY_MS;
    const gone = db
      .delete(t.workRecords)
      .where(
        and(
          isNotNull(t.workRecords.closedAt),
          lt(t.workRecords.closedAt, cutoff),
          or(
            eq(t.workRecords.kind, 'action'),
            and(eq(t.workRecords.kind, 'question'), eq(t.workRecords.state, 'expired')),
          ),
        ),
      )
      .returning({ sessionId: t.workRecords.sessionId })
      .all();
    return {
      expired,
      purged: gone.length,
      sessions: [...new Set([...expired.map((r) => r.sessionId), ...gone.map((g) => g.sessionId)])],
    };
  });
}

/** The session itself and the sessions whose own ticket is the same as its own. */
export function ticketSessions(db: Db, sessionId: string): string[] {
  const mine = db
    .select({ id: t.sessionWorkItems.workItemId })
    .from(t.sessionWorkItems)
    .where(and(eq(t.sessionWorkItems.sessionId, sessionId), eq(t.sessionWorkItems.main, true)))
    .all()
    .map((r) => r.id);
  const others =
    mine.length === 0
      ? []
      : db
          .select({ id: t.sessionWorkItems.sessionId })
          .from(t.sessionWorkItems)
          .where(
            and(inArray(t.sessionWorkItems.workItemId, mine), eq(t.sessionWorkItems.main, true)),
          )
          .all()
          .map((r) => r.id);
  return [sessionId, ...others.filter((id) => id !== sessionId)];
}

export interface Upserted {
  record: ActionRecord;
  /** True for a new item; false when the key found one. */
  created: boolean;
  /** The state it had before, when this write reopened it. */
  reopened: string | null;
}

/**
 * Adds an action item, or, when `key` names one already in this session (else in a session
 * of the same ticket), updates that one: a new version, never a second item. A closed one it
 * finds is opened again. Null when there is no such session.
 */
export function upsertAction(
  db: Db,
  sessionId: string,
  input: Record<string, unknown>,
  by: RecordAuthor,
  options: WriteOptions = {},
): Upserted | null {
  return atomic(db, () => {
    const key = typeof input.key === 'string' ? input.key : null;
    const found = key
      ? (findByKey(db, [sessionId], 'action', key) ??
        findByKey(db, ticketSessions(db, sessionId).slice(1), 'action', key))
      : null;
    if (found?.kind === 'action') {
      const { kind: _kind, key: _key, ...patch } = input;
      const reopen = found.closedAt !== null && patch.state === undefined;
      const record = updateRecord(db, found.id, reopen ? { ...patch, state: 'open' } : patch, by, {
        ...options,
        writer: sessionId,
      });
      if (record?.kind !== 'action') return null;
      return { record, created: false, reopened: reopen ? found.state : null };
    }
    const record = createRecord(db, sessionId, { ...input, kind: 'action' }, by, options);
    if (record === null) return null;
    if (record.kind !== 'action') throw new RecordError('not an action item');
    return { record, created: true, reopened: null };
  });
}

/** The session's open To do items, oldest change first. */
export function openOf(db: Db, sessionId: string): TodoRecord[] {
  const ids = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        eq(t.workRecords.sessionId, sessionId),
        inArray(t.workRecords.kind, [...TODO_KINDS]),
        isNull(t.workRecords.closedAt),
      ),
    )
    .orderBy(t.workRecords.updatedAt)
    .all()
    .map((r) => r.id);
  return todoRecords(db, ids);
}

/** Every open To do item, oldest change first. */
export function allOpen(db: Db): TodoRecord[] {
  const ids = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(and(inArray(t.workRecords.kind, [...TODO_KINDS]), isNull(t.workRecords.closedAt)))
    .orderBy(t.workRecords.updatedAt)
    .all()
    .map((r) => r.id);
  return todoRecords(db, ids);
}

// ------------------------------------------------------------------ the hooks

/** A change the owner made to an item a session keeps: its latest version by the owner. */
export interface OwnerChange {
  record: TodoRecord;
  /** The version's number: what the hook remembers telling. */
  n: number;
  state: string;
}

/**
 * The owner's changes to this session's items (its own, and those it wrote through a shared
 * key) in the last `withinMs`: the latest owner version of each, newest first.
 */
export function ownerChanges(
  db: Db,
  sessionId: string,
  now = Date.now(),
  withinMs = STALE_MS,
): OwnerChange[] {
  const written = db
    .select({ id: t.workRecordVersions.recordId })
    .from(t.workRecordVersions)
    .where(eq(t.workRecordVersions.sessionId, sessionId));
  const rows = db
    .select({
      id: t.workRecordVersions.recordId,
      n: t.workRecordVersions.n,
      state: t.workRecordVersions.state,
      at: t.workRecordVersions.at,
    })
    .from(t.workRecordVersions)
    .innerJoin(t.workRecords, eq(t.workRecords.id, t.workRecordVersions.recordId))
    .where(
      and(
        eq(t.workRecordVersions.author, 'owner'),
        gte(t.workRecordVersions.at, now - withinMs),
        inArray(t.workRecords.kind, [...TODO_KINDS]),
        or(eq(t.workRecords.sessionId, sessionId), inArray(t.workRecords.id, written)),
      ),
    )
    .orderBy(desc(t.workRecordVersions.at), desc(t.workRecordVersions.n))
    .all();
  const seen = new Set<string>();
  const out: OwnerChange[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const record = getRecord(db, row.id);
    if (isTodo(record)) out.push({ record, n: row.n, state: row.state });
  }
  return out;
}

/** This session's open items that expire within EXPIRY_WARNING_MS; not those put off. */
export function expiringSoon(db: Db, sessionId: string, now = Date.now()): TodoRecord[] {
  const times = todoTimes(db);
  const offs = putOffs(db);
  return openOf(db, sessionId).filter((r) => {
    const off = offs.get(r.id);
    return off?.until == null && expiresAt(r, times, off) - now <= EXPIRY_WARNING_MS;
  });
}

/** This session's open items nobody changed for a week. */
export function staleOf(db: Db, sessionId: string, now = Date.now()): TodoRecord[] {
  return openOf(db, sessionId).filter((r) => now - r.updatedAt >= STALE_MS);
}
