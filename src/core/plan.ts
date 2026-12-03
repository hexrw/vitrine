// Claude Code's own task list for a session, read back for the API.
//
// The list is derived from the transcript (TaskCreate/TaskUpdate/TaskList or,
// in older sessions, TodoWrite; see extract.ts) and stored with when each task
// changed. Claude Code also keeps the live list on disk under
// <claude dir>/tasks/<list>/, but only while its process runs: the folders of
// finished sessions are empty, so the disk is only a fallback for a running
// session whose transcript shows no list (a teammate may be filling a shared
// list). Its format is undocumented and is read defensively.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { asc, count, eq, inArray, sql } from 'drizzle-orm';
import type {
  ActivityState,
  PlanProgress,
  PlanResponse,
  PlanSource,
  PlanTask,
  PlanTaskState,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { MAX } from './extract.ts';
import { claudeDir } from './paths.ts';
import { excerpt } from './redact.ts';
import * as t from './schema.ts';

const STATES = new Set<string>(['pending', 'in_progress', 'completed']);
const toState = (s: string | null | undefined): PlanTaskState =>
  s && STATES.has(s) ? (s as PlanTaskState) : 'pending';

/** The stored list of a session, in order. */
export function storedTasks(
  db: Db,
  sessionId: string,
): { tasks: PlanTask[]; source: PlanSource | null } {
  const rows = db
    .select()
    .from(t.activityTasks)
    .where(eq(t.activityTasks.sessionId, sessionId))
    .orderBy(asc(t.activityTasks.position), asc(t.activityTasks.taskId))
    .all();
  const tasks = rows.map(
    (r, i): PlanTask => ({
      id: r.taskId,
      subject: r.subject,
      activeForm: r.activeForm,
      description: r.description,
      state: toState(r.status),
      position: i + 1,
      createdAt: r.createdAt,
      changedAt: r.changedAt,
      startedAt: r.startedAt,
      completedAt: r.completedAt,
    }),
  );
  const source = rows[0]?.source === 'todos' ? 'todos' : rows.length > 0 ? 'tasks' : null;
  return { tasks, source };
}

const MAX_TASK_FILES = 200;
const MAX_TASK_BYTES = 64 << 10;

/**
 * The live list in Claude Code's task folder: one JSON file per task
 * ({id, subject, status, activeForm?, description?}) under tasks/<session id>/
 * or tasks/session-<first 8 characters>/ (the session's team). Null when
 * there is none.
 */
export function diskTasks(sessionId: string, dir = join(claudeDir(), 'tasks')): PlanTask[] | null {
  for (const list of [sessionId, `session-${sessionId.slice(0, 8)}`]) {
    let names: string[];
    try {
      names = readdirSync(join(dir, list)).filter((n) => n.endsWith('.json'));
    } catch {
      continue;
    }
    const tasks: PlanTask[] = [];
    for (const name of names.slice(0, MAX_TASK_FILES)) {
      const path = join(dir, list, name);
      try {
        const st = statSync(path);
        if (!st.isFile() || st.size > MAX_TASK_BYTES) continue;
        const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const o = raw as Record<string, unknown>;
        const id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id) : null;
        const subject = typeof o.subject === 'string' ? o.subject : null;
        if (!id || !subject || o.status === 'deleted') continue;
        const text = (v: unknown, max: number) =>
          typeof v === 'string' && v.trim() ? excerpt(v, max) : null;
        tasks.push({
          id,
          subject: excerpt(subject, MAX.task),
          activeForm: text(o.activeForm, MAX.task),
          description: text(o.description, MAX.taskDescription),
          state: toState(typeof o.status === 'string' ? o.status : null),
          position: 0,
          createdAt: null,
          changedAt: Math.trunc(st.mtimeMs),
          startedAt: null,
          completedAt: null,
        });
      } catch {
        // a file being written or not a task
      }
    }
    if (tasks.length === 0) continue;
    const numeric = (id: string) => (/^\d+$/.test(id) ? Number(id) : Number.POSITIVE_INFINITY);
    tasks.sort((a, b) => numeric(a.id) - numeric(b.id) || a.id.localeCompare(b.id));
    return tasks.map((task, i) => ({ ...task, position: i + 1 }));
  }
  return null;
}

export const progressOf = (tasks: PlanTask[]): PlanProgress | null =>
  tasks.length === 0
    ? null
    : { done: tasks.filter((x) => x.state === 'completed').length, total: tasks.length };

export function sessionPlan(
  db: Db,
  session: { id: string; status: string },
  state: ActivityState,
  tasksDir?: string,
): PlanResponse {
  let { tasks, source } = storedTasks(db, session.id);
  if (tasks.length === 0 && session.status !== 'ended') {
    const disk = diskTasks(session.id, tasksDir);
    if (disk) {
      tasks = disk;
      source = 'disk';
    }
  }
  return {
    sessionId: session.id,
    state,
    tasks,
    progress: progressOf(tasks),
    source,
    now: Date.now(),
  };
}

/** done/total per session that has a stored list. */
export function taskProgress(db: Db, sessionIds?: string[]): Map<string, PlanProgress> {
  const rows = db
    .select({
      sessionId: t.activityTasks.sessionId,
      total: count(),
      done: sql<number>`sum(case when ${t.activityTasks.status} = 'completed' then 1 else 0 end)`,
    })
    .from(t.activityTasks)
    .where(sessionIds ? inArray(t.activityTasks.sessionId, sessionIds) : undefined)
    .groupBy(t.activityTasks.sessionId)
    .all();
  return new Map(rows.map((r) => [r.sessionId, { done: Number(r.done ?? 0), total: r.total }]));
}
