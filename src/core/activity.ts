// Stores what the extractor finds in a transcript and reads it back for the
// API: the activity of one session, and a small brief per board card.
import { and, asc, count, desc, eq, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import {
  type ActivityBrief,
  type ActivityFacts,
  type ActivityResponse,
  type ActivityState,
  type CheckKind,
  type CheckRun,
  type CheckStatus,
  type CommitInfo,
  ITEM_KINDS,
  type ItemKind,
  type PullRequestInfo,
  type TimelineEntry,
  type TimelineKind,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { decisionTimeline } from './decisions.ts';
import {
  type CarryState,
  type DecisionDelta,
  type Delta,
  type EventKind,
  SUBSTANTIAL,
  type TaskItem,
  type TaskOp,
} from './extract.ts';
import { parsePullRequestUrl } from './forge.ts';
import { readAgentMeta, resetHistory, rollupDays, storeAgent, storeSpend } from './history.ts';
import { clip } from './redact.ts';
import { pullRequestCounts } from './refs.ts';
import * as t from './schema.ts';
import { linkRefs } from './work.ts';

/**
 * Bump when extraction changes: stored activity of an older version is read
 * again. 3: working time from the transcript's timeline, agent time, the
 * folder each commit was made in. 4: the skills and slash commands used.
 * 5: the usage history (history.ts): spending per subagent, cache writes by
 * lifetime, web searches, rates, tool calls and working time per model.
 */
export const PARSER_VERSION = 5;

/** Reports of ended turns kept per session (the newest report is kept on its own). */
export const KEPT_REPORTS = 6;

/** Per session. Past these, new entries of that kind are dropped (prompts, commits and PRs never). */
export const CAPS = { events: 3000, files: 500, link: 60, ticket: 60, branch: 30, pr: 100 };

const KEPT_PAST_CAP = new Set<EventKind>(['prompt', 'commit', 'pr']);

type ActivityRow = typeof t.activity.$inferSelect;

export interface Cursor {
  path: string;
  sessionId: string;
  agentId: string | null;
  byteOffset: number;
  size: number;
  mtime: number | null;
  head: string | null;
  lines: number;
  malformed: number;
}

function parseCounts(json: string | null): Record<string, number> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, number> = {};
    for (const [key, n] of Object.entries(value)) if (typeof n === 'number') out[key] = n;
    return out;
  } catch {
    return {};
  }
}

function addCounts(into: Record<string, number>, from: Record<string, number>): number {
  let total = 0;
  for (const [key, n] of Object.entries(from)) {
    into[key] = (into[key] ?? 0) + n;
    total += n;
  }
  return total;
}

const minOf = (a: number | null | undefined, b: number | null) =>
  a == null ? b : b === null ? a : Math.min(a, b);
const maxOf = (a: number | null | undefined, b: number | null) =>
  a == null ? b : b === null ? a : Math.max(a, b);

function visible(delta: Delta): boolean {
  return (
    delta.prompts > 0 ||
    delta.message !== null ||
    delta.shortMessage !== null ||
    delta.recap !== null ||
    delta.events.length > 0 ||
    delta.bumps.length > 0 ||
    delta.files.size > 0 ||
    delta.refs.size > 0 ||
    Object.keys(delta.tools).length > 0 ||
    Object.keys(delta.models).length > 0 ||
    delta.activeMs > 0 ||
    delta.workMs > 0 ||
    delta.agentMs > 0 ||
    delta.turns > 0 ||
    delta.report !== null ||
    delta.reports.length > 0 ||
    delta.usage.size > 0 ||
    delta.spend.size > 0 ||
    delta.days.size > 0 ||
    delta.tasks.length > 0 ||
    delta.decisions.size > 0 ||
    delta.skills.size > 0 ||
    delta.cache !== null
  );
}

function mergeRow(
  row: ActivityRow | undefined,
  sessionId: string,
  delta: Delta,
  main: boolean,
  inserted: { events: number; commits: number },
  now: number,
): typeof t.activity.$inferInsert {
  const models = parseCounts(row?.models ?? null);
  addCounts(models, delta.models);
  const tools = parseCounts(row?.tools ?? null);
  const calls = addCounts(tools, delta.tools);
  // The main conversation's cache: the newest mark wins (only the session's own transcript has one).
  const cache = delta.cache && delta.cache.at >= (row?.cacheAt ?? -1) ? delta.cache : null;
  let lastMessage = row?.lastMessage ?? null;
  let lastMessageAt = row?.lastMessageAt ?? null;
  if (delta.message) {
    lastMessage = delta.message.text;
    lastMessageAt = delta.message.at;
  } else if (delta.shortMessage && (lastMessage === null || lastMessage.length < SUBSTANTIAL)) {
    lastMessage = delta.shortMessage.text;
    lastMessageAt = delta.shortMessage.at;
  }
  return {
    sessionId,
    version: PARSER_VERSION,
    cwd: (main ? delta.cwd : null) ?? row?.cwd ?? null,
    branch: delta.branch ?? row?.branch ?? null,
    firstPrompt: row?.firstPrompt ?? delta.firstPrompt?.text ?? null,
    firstPromptAt: row?.firstPrompt ? row.firstPromptAt : (delta.firstPrompt?.at ?? null),
    prompts: (row?.prompts ?? 0) + delta.prompts,
    lastMessage,
    lastMessageAt,
    recap: delta.recap?.text ?? row?.recap ?? null,
    recapAt: delta.recap?.at ?? row?.recapAt ?? null,
    startedAt: minOf(row?.startedAt, delta.startedAt),
    endedAt: maxOf(row?.endedAt, delta.endedAt),
    activeMs: (row?.activeMs ?? 0) + delta.activeMs,
    workMs: (row?.workMs ?? 0) + delta.workMs,
    agentMs: (row?.agentMs ?? 0) + delta.agentMs,
    models: JSON.stringify(models),
    tools: JSON.stringify(tools),
    toolCalls: (row?.toolCalls ?? 0) + calls,
    subagents: (row?.subagents ?? 0) + delta.subagents,
    commits: (row?.commits ?? 0) + inserted.commits,
    events: (row?.events ?? 0) + inserted.events,
    updatedAt: now,
    turns: (row?.turns ?? 0) + delta.turns,
    report: delta.report?.text ?? row?.report ?? null,
    reportAt: delta.report ? delta.report.at : (row?.reportAt ?? null),
    reportTurnAt: delta.report ? delta.report.turnAt : (row?.reportTurnAt ?? null),
    cacheAt: cache ? cache.at : (row?.cacheAt ?? null),
    cacheLifetime: cache ? cache.lifetimeMs : (row?.cacheLifetime ?? null),
    cacheFrom: cache ? cache.from : (row?.cacheFrom ?? null),
    cacheTokens: cache ? cache.tokens : (row?.cacheTokens ?? null),
  };
}

function storeReports(db: Db, sessionId: string, delta: Delta): void {
  if (delta.reports.length === 0) return;
  for (const report of delta.reports) {
    db.insert(t.activityReports)
      .values({ sessionId, at: report.at ?? 0, turnAt: report.turnAt, text: report.text })
      .run();
  }
  const keep = db
    .select({ id: t.activityReports.id })
    .from(t.activityReports)
    .where(eq(t.activityReports.sessionId, sessionId))
    .orderBy(desc(t.activityReports.at), desc(t.activityReports.id))
    .limit(KEPT_REPORTS)
    .all()
    .map((r) => r.id);
  db.delete(t.activityReports)
    .where(and(eq(t.activityReports.sessionId, sessionId), notInArray(t.activityReports.id, keep)))
    .run();
}

function storeUsage(db: Db, sessionId: string, delta: Delta): void {
  for (const [key, u] of delta.usage) {
    const [day = '', model = '', sub = '0'] = key.split('\0');
    const values = { sessionId, day, model, subagent: Number(sub), ...u };
    db.insert(t.activityUsage)
      .values(values)
      .onConflictDoUpdate({
        target: [
          t.activityUsage.sessionId,
          t.activityUsage.day,
          t.activityUsage.model,
          t.activityUsage.subagent,
        ],
        set: {
          replies: sql`${t.activityUsage.replies} + ${u.replies}`,
          input: sql`${t.activityUsage.input} + ${u.input}`,
          output: sql`${t.activityUsage.output} + ${u.output}`,
          cacheRead: sql`${t.activityUsage.cacheRead} + ${u.cacheRead}`,
          cacheWrite: sql`${t.activityUsage.cacheWrite} + ${u.cacheWrite}`,
        },
      })
      .run();
  }
  for (const [day, d] of delta.days) {
    db.insert(t.activityDays)
      .values({ sessionId, day, ...d })
      .onConflictDoUpdate({
        target: [t.activityDays.sessionId, t.activityDays.day],
        set: {
          activeMs: sql`${t.activityDays.activeMs} + ${d.activeMs}`,
          workMs: sql`${t.activityDays.workMs} + ${d.workMs}`,
          agentMs: sql`${t.activityDays.agentMs} + ${d.agentMs}`,
          turns: sql`${t.activityDays.turns} + ${d.turns}`,
          prompts: sql`${t.activityDays.prompts} + ${d.prompts}`,
          firstAt: sql`coalesce(min(${t.activityDays.firstAt}, ${d.firstAt}), ${t.activityDays.firstAt}, ${d.firstAt})`,
          lastAt: sql`coalesce(max(${t.activityDays.lastAt}, ${d.lastAt}), ${t.activityDays.lastAt}, ${d.lastAt})`,
        },
      })
      .run();
  }
}

type TaskRow = typeof t.activityTasks.$inferSelect;

/** A task's times after its status moved to `status` at `at`. */
function moved(row: TaskRow | null | undefined, status: string, at: number) {
  if (row && row.status === status) {
    return { changedAt: row.changedAt, startedAt: row.startedAt, completedAt: row.completedAt };
  }
  return {
    changedAt: at,
    startedAt: row?.startedAt ?? (status === 'in_progress' ? at : null),
    completedAt: status === 'completed' ? at : null,
  };
}

/** Applies changes to the stored task list in the order they happened. */
function storeTasks(db: Db, sessionId: string, ops: TaskOp[]): void {
  if (ops.length === 0) return;
  const bySession = eq(t.activityTasks.sessionId, sessionId);
  const one = (id: string) =>
    db
      .select()
      .from(t.activityTasks)
      .where(and(bySession, eq(t.activityTasks.taskId, id)))
      .get();
  for (const op of ops) {
    if (op.op === 'create') {
      // Ids only grow within one list: an id seen before means Claude Code
      // started a new list (a resumed session), so the old one is gone.
      if (one(op.task.id)) db.delete(t.activityTasks).where(bySession).run();
      const last = db
        .select({ n: sql<number>`coalesce(max(${t.activityTasks.position}), 0)` })
        .from(t.activityTasks)
        .where(bySession)
        .get();
      const values = {
        sessionId,
        taskId: op.task.id,
        subject: op.task.subject,
        activeForm: op.task.activeForm,
        description: op.task.description,
        status: 'pending',
        position: (last?.n ?? 0) + 1,
        source: 'tasks',
        createdAt: op.at,
        changedAt: op.at,
        startedAt: null,
        completedAt: null,
      };
      db.insert(t.activityTasks)
        .values(values)
        .onConflictDoUpdate({
          target: [t.activityTasks.sessionId, t.activityTasks.taskId],
          set: values,
        })
        .run();
    } else if (op.op === 'update') {
      const row = one(op.id);
      if (!row) continue;
      const where = and(bySession, eq(t.activityTasks.taskId, op.id));
      if (op.status === 'deleted') {
        db.delete(t.activityTasks).where(where).run();
        continue;
      }
      db.update(t.activityTasks)
        .set({
          subject: op.subject ?? row.subject,
          activeForm: op.activeForm ?? row.activeForm,
          description: op.description ?? row.description,
          ...(op.status ? { status: op.status, ...moved(row, op.status, op.at) } : {}),
        })
        .where(where)
        .run();
    } else {
      replaceTasks(db, sessionId, op.at, op.source, op.tasks);
    }
  }
}

/** A whole new list: rows that match keep their times (TodoWrite items match by text, tasks by id). */
function replaceTasks(
  db: Db,
  sessionId: string,
  at: number,
  source: 'tasks' | 'todos',
  tasks: TaskItem[],
): void {
  const bySession = eq(t.activityTasks.sessionId, sessionId);
  const rows = db.select().from(t.activityTasks).where(bySession).all();
  const used = new Set<TaskRow>();
  const match = (task: TaskItem) => {
    const found =
      (source === 'todos' ? rows.find((r) => !used.has(r) && r.subject === task.subject) : null) ??
      rows.find((r) => !used.has(r) && r.taskId === task.id);
    if (found) used.add(found);
    return found;
  };
  const next = tasks
    .filter((task) => task.status !== 'deleted')
    .map((task, i) => {
      const row = match(task);
      return {
        sessionId,
        taskId: task.id,
        subject: task.subject,
        activeForm: task.activeForm ?? row?.activeForm ?? null,
        description: task.description ?? row?.description ?? null,
        status: task.status,
        position: i + 1,
        source,
        createdAt: row?.createdAt ?? at,
        ...moved(row, task.status, at),
      };
    });
  db.delete(t.activityTasks).where(bySession).run();
  const seen = new Set<string>();
  for (const values of next) {
    if (seen.has(values.taskId)) continue;
    seen.add(values.taskId);
    db.insert(t.activityTasks).values(values).run();
  }
}

type DecisionDetail = Partial<
  Pick<DecisionDelta, 'action' | 'feedback' | 'questions' | 'answers' | 'notes' | 'plan'>
>;

function storeDecisions(db: Db, sessionId: string, decisions: Iterable<DecisionDelta>): void {
  for (const d of decisions) {
    const where = and(
      eq(t.activityDecisions.sessionId, sessionId),
      eq(t.activityDecisions.key, d.key),
    );
    if (d.drop) {
      db.delete(t.activityDecisions).where(where).run();
      continue;
    }
    const row = db.select().from(t.activityDecisions).where(where).get();
    const detail: DecisionDetail = row ? (parseDetail(row.detail) as DecisionDetail) : {};
    for (const field of ['action', 'feedback', 'questions', 'answers', 'notes', 'plan'] as const) {
      const value = d[field];
      if (value !== null) Object.assign(detail, { [field]: value });
    }
    const values = {
      sessionId,
      key: d.key,
      kind: row?.kind ?? d.kind,
      outcome: d.outcome ?? row?.outcome ?? 'pending',
      askedAt: d.askedAt ?? row?.askedAt ?? null,
      at: d.at ?? row?.at ?? null,
      tool: d.tool ?? row?.tool ?? null,
      text: d.text ?? row?.text ?? null,
      detail: JSON.stringify(detail),
      agentId: row ? row.agentId : d.agentId,
    };
    if (row) db.update(t.activityDecisions).set(values).where(where).run();
    else db.insert(t.activityDecisions).values(values).run();
  }
}

/**
 * Stores one pass over one transcript file: its facts and how far it got,
 * in one transaction, so a pass is either counted once or not at all.
 * Returns whether anything a reader would see changed.
 */
export function storeDelta(db: Db, cursor: Cursor, state: CarryState, delta: Delta): boolean {
  const now = Date.now();
  const { sessionId } = cursor;
  const changed = visible(delta);
  atomic(db, () => {
    if (changed) {
      const row = db.select().from(t.activity).where(eq(t.activity.sessionId, sessionId)).get();
      const inserted = { events: 0, commits: 0 };
      const full = (row?.events ?? 0) >= CAPS.events;
      for (const event of delta.events) {
        if (full && !KEPT_PAST_CAP.has(event.kind)) continue;
        const { id } = db
          .insert(t.activityEvents)
          .values({
            sessionId,
            at: event.at,
            kind: event.kind,
            text: event.text,
            ref: event.ref,
            status: event.status,
            detail: event.detail ? JSON.stringify(event.detail) : null,
            runs: event.runs,
            agentId: event.agentId,
          })
          .returning({ id: t.activityEvents.id })
          .get();
        inserted.events++;
        if (event.kind === 'commit') inserted.commits++;
        state.lastEvent = { id, key: event.key };
      }
      for (const bump of delta.bumps) {
        db.update(t.activityEvents)
          .set({
            runs: sql`${t.activityEvents.runs} + ${bump.runs}`,
            status: bump.status,
            detail: bump.detail ? JSON.stringify(bump.detail) : null,
          })
          .where(and(eq(t.activityEvents.id, bump.id), eq(t.activityEvents.sessionId, sessionId)))
          .run();
      }
      storeFiles(db, sessionId, delta);
      storeRefs(db, sessionId, delta);
      storeReports(db, sessionId, delta);
      storeUsage(db, sessionId, delta);
      const days = storeSpend(db, sessionId, cursor.agentId, delta.spend, now);
      if (cursor.agentId !== null && days.length > 0) {
        const agentId = cursor.agentId;
        storeAgent(db, sessionId, agentId, () => readAgentMeta(cursor.path), delta.firstAt);
      }
      rollupDays(db, days, now);
      storeTasks(db, sessionId, delta.tasks);
      storeDecisions(db, sessionId, delta.decisions.values());
      storeSkills(db, sessionId, delta);
      // Pull requests, issues and tickets it names join the work model. A
      // failure there (rolled back on its own) never stops the reading.
      if (delta.refs.size > 0) {
        try {
          linkRefs(db, sessionId, delta.refs.values());
        } catch (error) {
          console.error(error);
        }
      }
      const next = mergeRow(row, sessionId, delta, cursor.agentId === null, inserted, now);
      db.insert(t.activity)
        .values(next)
        .onConflictDoUpdate({ target: t.activity.sessionId, set: next })
        .run();
      // The session began when its transcript did, however late its row was made (a resume).
      if (next.startedAt) {
        db.update(t.sessions)
          .set({ startedAt: next.startedAt })
          .where(
            and(
              eq(t.sessions.id, sessionId),
              or(isNull(t.sessions.startedAt), gt(t.sessions.startedAt, next.startedAt)),
            ),
          )
          .run();
      }
    }
    const record = {
      path: cursor.path,
      sessionId,
      agentId: cursor.agentId,
      byteOffset: cursor.byteOffset,
      size: cursor.size,
      mtime: cursor.mtime,
      head: cursor.head,
      state: JSON.stringify(state),
      lines: cursor.lines + delta.lines,
      malformed: cursor.malformed + delta.malformed,
      indexedAt: now,
    };
    db.insert(t.transcripts)
      .values(record)
      .onConflictDoUpdate({ target: t.transcripts.path, set: record })
      .run();
  });
  return changed;
}

/** Uses of skills and slash commands, added to what earlier reads counted. */
function storeSkills(db: Db, sessionId: string, delta: Delta): void {
  for (const use of delta.skills.values()) {
    db.insert(t.activitySkills)
      .values({
        sessionId,
        skill: use.name,
        via: use.via,
        uses: use.uses,
        firstAt: use.firstAt,
        lastAt: use.lastAt,
      })
      .onConflictDoUpdate({
        target: [t.activitySkills.sessionId, t.activitySkills.skill, t.activitySkills.via],
        set: {
          uses: sql`${t.activitySkills.uses} + ${use.uses}`,
          firstAt: sql`coalesce(min(${t.activitySkills.firstAt}, ${use.firstAt}), ${t.activitySkills.firstAt}, ${use.firstAt})`,
          lastAt: sql`coalesce(max(${t.activitySkills.lastAt}, ${use.lastAt}), ${t.activitySkills.lastAt}, ${use.lastAt})`,
        },
      })
      .run();
  }
}

function storeFiles(db: Db, sessionId: string, delta: Delta): void {
  if (delta.files.size === 0) return;
  const have =
    db
      .select({ n: count() })
      .from(t.activityFiles)
      .where(eq(t.activityFiles.sessionId, sessionId))
      .get()?.n ?? 0;
  for (const [path, file] of delta.files) {
    const where = and(eq(t.activityFiles.sessionId, sessionId), eq(t.activityFiles.path, path));
    const set = {
      edits: sql`${t.activityFiles.edits} + ${file.edits}`,
      created: sql`max(${t.activityFiles.created}, ${file.created ? 1 : 0})`,
      firstAt: sql`coalesce(${t.activityFiles.firstAt}, ${file.firstAt})`,
      lastAt: sql`coalesce(${file.lastAt}, ${t.activityFiles.lastAt})`,
    };
    if (have >= CAPS.files) {
      db.update(t.activityFiles).set(set).where(where).run();
      continue;
    }
    db.insert(t.activityFiles)
      .values({
        sessionId,
        path,
        edits: file.edits,
        created: file.created ? 1 : 0,
        firstAt: file.firstAt,
        lastAt: file.lastAt,
      })
      .onConflictDoUpdate({ target: [t.activityFiles.sessionId, t.activityFiles.path], set })
      .run();
  }
}

function storeRefs(db: Db, sessionId: string, delta: Delta): void {
  if (delta.refs.size === 0) return;
  const have = new Map(
    db
      .select({ kind: t.activityRefs.kind, n: count() })
      .from(t.activityRefs)
      .where(eq(t.activityRefs.sessionId, sessionId))
      .groupBy(t.activityRefs.kind)
      .all()
      .map((r) => [r.kind, r.n]),
  );
  for (const ref of delta.refs.values()) {
    const set = {
      mentions: sql`${t.activityRefs.mentions} + ${ref.mentions}`,
      created: sql`max(${t.activityRefs.created}, ${ref.created ? 1 : 0})`,
      label: sql`coalesce(${t.activityRefs.label}, ${ref.label})`,
      firstAt: sql`coalesce(${t.activityRefs.firstAt}, ${ref.firstAt})`,
      lastAt: sql`coalesce(${ref.lastAt}, ${t.activityRefs.lastAt})`,
    };
    const where = and(
      eq(t.activityRefs.sessionId, sessionId),
      eq(t.activityRefs.kind, ref.kind),
      eq(t.activityRefs.value, ref.value),
    );
    if ((have.get(ref.kind) ?? 0) >= CAPS[ref.kind]) {
      db.update(t.activityRefs).set(set).where(where).run();
      continue;
    }
    db.insert(t.activityRefs)
      .values({
        sessionId,
        kind: ref.kind,
        value: ref.value,
        label: ref.label,
        created: ref.created ? 1 : 0,
        mentions: ref.mentions,
        firstAt: ref.firstAt,
        lastAt: ref.lastAt,
      })
      .onConflictDoUpdate({
        target: [t.activityRefs.sessionId, t.activityRefs.kind, t.activityRefs.value],
        set,
      })
      .run();
    have.set(ref.kind, (have.get(ref.kind) ?? 0) + 1);
  }
}

/**
 * Forgets everything read from a session's transcripts, so they are read again from the start.
 * `history`: its usage history too; leave it when there is no transcript left to read it from.
 */
export function resetActivity(db: Db, sessionId: string, { history = true } = {}): void {
  atomic(db, () => {
    if (history) resetHistory(db, sessionId);
    db.delete(t.activity).where(eq(t.activity.sessionId, sessionId)).run();
    db.delete(t.activityEvents).where(eq(t.activityEvents.sessionId, sessionId)).run();
    db.delete(t.activityFiles).where(eq(t.activityFiles.sessionId, sessionId)).run();
    db.delete(t.activityRefs).where(eq(t.activityRefs.sessionId, sessionId)).run();
    db.delete(t.activityReports).where(eq(t.activityReports.sessionId, sessionId)).run();
    db.delete(t.activityTasks).where(eq(t.activityTasks.sessionId, sessionId)).run();
    db.delete(t.activityDecisions).where(eq(t.activityDecisions.sessionId, sessionId)).run();
    db.delete(t.activityUsage).where(eq(t.activityUsage.sessionId, sessionId)).run();
    db.delete(t.activityDays).where(eq(t.activityDays.sessionId, sessionId)).run();
    db.delete(t.activitySkills).where(eq(t.activitySkills.sessionId, sessionId)).run();
    db.delete(t.transcripts).where(eq(t.transcripts.sessionId, sessionId)).run();
  });
}

/** The parser version a session's stored activity was read with, if any. */
export function storedVersion(db: Db, sessionId: string): number | null {
  const row = db
    .select({ version: t.activity.version })
    .from(t.activity)
    .where(eq(t.activity.sessionId, sessionId))
    .get();
  return row?.version ?? null;
}

// ------------------------------------------------------------------- reading

export interface IndexStatus {
  state: ActivityState;
  bytesRead: number;
  bytesTotal: number;
}

function parseDetail(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const CHECK_KINDS = new Set<string>(['test', 'build', 'check']);
const STATUSES = new Set<string>(['passed', 'failed', 'unknown']);
const EVENT_KINDS = new Set<string>([
  'prompt',
  'commit',
  'pr',
  'test',
  'build',
  'check',
  'subagent',
  'idle',
]);
const toStatus = (s: string | null): CheckStatus | null =>
  s !== null && STATUSES.has(s) ? (s as CheckStatus) : null;

function factsOf(row: ActivityRow): ActivityFacts {
  const models = parseCounts(row.models);
  const model = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    firstPrompt: row.firstPrompt,
    firstPromptAt: row.firstPromptAt,
    prompts: row.prompts,
    lastMessage: row.lastMessage,
    lastMessageAt: row.lastMessageAt,
    recap: row.recap,
    recapAt: row.recapAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    activeMs: row.activeMs,
    workMs: row.workMs,
    agentMs: row.agentMs,
    model,
    models,
    tools: parseCounts(row.tools),
    toolCalls: row.toolCalls,
    subagents: row.subagents,
    cwd: row.cwd,
  };
}

/**
 * Every pull request linked to a session, as the work model has them (the one
 * list its counts, its activity and its work all read): created ones first,
 * then the others by when they were first mentioned. Titles fall back to what
 * the transcript said; times are the first mention, else when it was linked.
 */
function sessionPullRequests(
  db: Db,
  sessionId: string,
  refs: (typeof t.activityRefs.$inferSelect)[],
): PullRequestInfo[] {
  const mentioned = new Map<string, typeof t.activityRefs.$inferSelect>();
  for (const r of refs) {
    if (r.kind !== 'pr') continue;
    const url = parsePullRequestUrl(r.value)?.url;
    if (url && !mentioned.has(url)) mentioned.set(url, r);
  }
  return db
    .select({ link: t.sessionPullRequests, pull: t.pullRequests })
    .from(t.sessionPullRequests)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.sessionPullRequests.pullRequestId))
    .where(eq(t.sessionPullRequests.sessionId, sessionId))
    .all()
    .map(({ link, pull }): PullRequestInfo => {
      const ref = mentioned.get(pull.url);
      return {
        url: pull.url,
        repo: pull.repoPath,
        number: pull.number,
        title: pull.title ?? ref?.label ?? null,
        created: link.created,
        at: ref?.firstAt ?? link.createdAt,
      };
    })
    .sort(
      (a, b) =>
        Number(b.created) - Number(a.created) ||
        (a.at ?? 0) - (b.at ?? 0) ||
        a.url.localeCompare(b.url),
    );
}

const TIMELINE_HEAD = 100;
const TIMELINE_TAIL = 300;

/** Everything stored about one session's activity, shaped for the API. */
export function getActivity(db: Db, sessionId: string, status: IndexStatus): ActivityResponse {
  const row = db.select().from(t.activity).where(eq(t.activity.sessionId, sessionId)).get();
  const bySession = eq(t.activityFiles.sessionId, sessionId);
  const files = db
    .select()
    .from(t.activityFiles)
    .where(bySession)
    .orderBy(desc(t.activityFiles.edits), asc(t.activityFiles.path))
    .limit(200)
    .all()
    .map((f) => ({ path: f.path, edits: f.edits, created: f.created === 1, lastAt: f.lastAt }));
  const filesTotal = db.select({ n: count() }).from(t.activityFiles).where(bySession).get()?.n ?? 0;

  const events = db
    .select()
    .from(t.activityEvents)
    .where(eq(t.activityEvents.sessionId, sessionId))
    .orderBy(asc(t.activityEvents.at), asc(t.activityEvents.id))
    .all();
  const commits: CommitInfo[] = [];
  const checks: CheckRun[] = [];
  const timeline: TimelineEntry[] = [];
  for (const e of events) {
    if (!EVENT_KINDS.has(e.kind)) continue;
    const detail = parseDetail(e.detail);
    const bySubagent = e.agentId !== null;
    const status = toStatus(e.status);
    if (e.kind === 'commit') {
      commits.push({
        at: e.at,
        sha: e.ref,
        subject: e.text,
        branch: strOrNull(detail.branch),
        bySubagent,
      });
    } else if (CHECK_KINDS.has(e.kind)) {
      checks.push({
        at: e.at,
        lastAt: numOrNull(detail.lastAt) ?? e.at,
        kind: e.kind as CheckKind,
        command: e.text ?? e.kind,
        status: status ?? 'unknown',
        passed: numOrNull(detail.passed),
        failed: numOrNull(detail.failed),
        runs: e.runs,
        bySubagent,
      });
    }
    timeline.push({
      at: e.at,
      kind: e.kind as TimelineKind,
      text: e.text,
      ref: e.ref,
      status,
      runs: e.runs,
      durationMs: e.kind === 'idle' ? numOrNull(detail.ms) : null,
      bySubagent,
      itemKind: null,
      decision: null,
    });
  }
  const items = db
    .select({
      id: t.items.id,
      kind: t.items.kind,
      title: t.items.title,
      createdAt: t.items.createdAt,
    })
    .from(t.items)
    .where(and(eq(t.items.sessionId, sessionId), isNull(t.items.trashedAt)))
    .all();
  for (const item of items) {
    const kind = ITEM_KINDS.find((k) => k === item.kind) ?? 'file';
    timeline.push({
      at: item.createdAt ?? 0,
      kind: 'item',
      text: item.title,
      ref: String(item.id),
      status: null,
      runs: 1,
      durationMs: null,
      bySubagent: false,
      itemKind: kind satisfies ItemKind,
      decision: null,
    });
  }
  const session = db
    .select({
      id: t.sessions.id,
      status: t.sessions.status,
      waitingFor: t.sessions.waitingFor,
      statusAt: t.sessions.statusAt,
    })
    .from(t.sessions)
    .where(eq(t.sessions.id, sessionId))
    .get();
  timeline.push(
    ...decisionTimeline(
      db,
      session ?? { id: sessionId, status: null, waitingFor: null, statusAt: null },
    ),
  );

  const refs = db
    .select()
    .from(t.activityRefs)
    .where(eq(t.activityRefs.sessionId, sessionId))
    .all();
  const pulls = sessionPullRequests(db, sessionId, refs);
  // One 'pr' entry per pull request the session created, from the same list: the first
  // time it was created (a repeated create of the same one folds), or when it was first seen.
  const created = new Map(pulls.filter((p) => p.created).map((p) => [p.url, p]));
  const placed = new Set<string>();
  const kept = timeline.filter((entry) => {
    if (entry.kind !== 'pr') return true;
    const url = entry.ref ? (parsePullRequestUrl(entry.ref)?.url ?? entry.ref) : null;
    if (!url || !created.has(url) || placed.has(url)) return false;
    placed.add(url);
    entry.ref = url;
    return true;
  });
  for (const [url, pr] of created) {
    if (placed.has(url)) continue;
    kept.push({
      at: pr.at ?? 0,
      kind: 'pr',
      text: pr.title,
      ref: url,
      status: null,
      runs: 1,
      durationMs: null,
      bySubagent: false,
      itemKind: null,
      decision: null,
    });
  }
  timeline.length = 0;
  timeline.push(...kept);
  timeline.sort((a, b) => a.at - b.at);
  const omitted = Math.max(0, timeline.length - TIMELINE_HEAD - TIMELINE_TAIL);
  if (omitted > 0) timeline.splice(TIMELINE_HEAD, omitted);
  const pullRequests: PullRequestInfo[] = pulls;
  const byMentions = (a: { mentions: number; firstAt: number | null }, b: typeof a) =>
    b.mentions - a.mentions || (a.firstAt ?? 0) - (b.firstAt ?? 0);

  return {
    sessionId,
    state: status.state,
    progress: { bytesRead: status.bytesRead, bytesTotal: status.bytesTotal },
    facts: row ? factsOf(row) : null,
    files,
    filesTotal,
    commits,
    pullRequests,
    pullRequestCounts: pullRequestCounts(pullRequests),
    branches: refs
      .filter((r) => r.kind === 'branch')
      .sort((a, b) => (a.firstAt ?? 0) - (b.firstAt ?? 0))
      .map((r) => ({ name: r.value, firstAt: r.firstAt })),
    tickets: refs
      .filter((r) => r.kind === 'ticket')
      .sort(byMentions)
      .slice(0, 30)
      .map((r) => ({ key: r.value, mentions: r.mentions, firstAt: r.firstAt })),
    links: refs
      .filter((r) => r.kind === 'link')
      .sort(byMentions)
      .slice(0, 40)
      .map((r) => ({ url: r.value, mentions: r.mentions, firstAt: r.firstAt })),
    checks,
    timeline,
    timelineOmitted: omitted,
    now: Date.now(),
  };
}

/** The card-sized brief of every session that has stored activity. */
export function activityBriefs(db: Db, sessionIds?: string[]): Map<string, ActivityBrief> {
  const briefs = new Map<string, ActivityBrief>();
  const rows = db
    .select({
      sessionId: t.activity.sessionId,
      firstPrompt: t.activity.firstPrompt,
      branch: t.activity.branch,
      prompts: t.activity.prompts,
      commits: t.activity.commits,
      lastMessageAt: t.activity.lastMessageAt,
    })
    .from(t.activity)
    .where(sessionIds ? inArray(t.activity.sessionId, sessionIds) : undefined)
    .all();
  if (rows.length === 0) return briefs;
  const files = new Map(
    db
      .select({ sessionId: t.activityFiles.sessionId, n: count() })
      .from(t.activityFiles)
      .where(sessionIds ? inArray(t.activityFiles.sessionId, sessionIds) : undefined)
      .groupBy(t.activityFiles.sessionId)
      .all()
      .map((r) => [r.sessionId, r.n]),
  );
  const created = new Map<string, string[]>();
  for (const r of db
    .select({ sessionId: t.activityRefs.sessionId, url: t.activityRefs.value })
    .from(t.activityRefs)
    .where(
      and(
        // By session and kind, the key's first two: the kind alone reads every ref there is.
        inArray(
          t.activityRefs.sessionId,
          sessionIds ?? db.select({ id: t.activity.sessionId }).from(t.activity),
        ),
        eq(t.activityRefs.kind, 'pr'),
        eq(t.activityRefs.created, 1),
      ),
    )
    .all()) {
    created.set(r.sessionId, [...(created.get(r.sessionId) ?? []), r.url]);
  }
  for (const r of rows) {
    const prs = created.get(r.sessionId) ?? [];
    briefs.set(r.sessionId, {
      firstPrompt: r.firstPrompt ? clip(r.firstPrompt.replace(/\s+/g, ' ').trim(), 240) : null,
      prUrl: prs.length === 1 ? (prs[0] ?? null) : null,
      branch: r.branch,
      prompts: r.prompts,
      commits: r.commits,
      files: files.get(r.sessionId) ?? 0,
      lastMessageAt: r.lastMessageAt,
    });
  }
  return briefs;
}
