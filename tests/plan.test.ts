import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import { sessionPlan } from '../src/core/plan.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { PlanResponse } from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-plan-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const CWD = '/Users/me/Work/shop';
const DIR = join(CLAUDE, 'projects', encodeCwd(CWD));
const TASKS = 'aaaaaaaa-0000-4000-8000-000000000001';
const TODOS = 'bbbbbbbb-0000-4000-8000-000000000002';
const LIVE = 'cccccccc-0000-4000-8000-000000000003';
const ENDED = 'dddddddd-0000-4000-8000-000000000004';
const SNAPSHOT = 'eeeeeeee-0000-4000-8000-000000000005';
const RESTART = 'ffffffff-0000-4000-8000-000000000006';
const min = (m: number) => T0 + m * 60_000;

const L = lines({ sessionId: TASKS, cwd: CWD });
const created = (id: string, subject: string) => ({
  toolUseResult: { task: { id, subject } },
});
const updated = (id: string, from: string, to: string) => ({
  toolUseResult: {
    success: true,
    taskId: id,
    updatedFields: ['status'],
    statusChange: { from, to },
  },
});

const TASK_LINES = [
  L.typed(0, 'Plan the cart work'),
  L.tool(1, 'tc1', 'TaskCreate', {
    subject: 'Fix totals',
    description: 'Round once, at checkout',
    activeForm: 'Fixing totals',
  }),
  L.answer(1, 'tc1', 'Task #1 created successfully: Fix totals', created('1', 'Fix totals')),
  L.tool(2, 'tc2', 'TaskCreate', { subject: 'Write the test', activeForm: 'Writing the test' }),
  L.answer(
    2,
    'tc2',
    'Task #2 created successfully: Write the test',
    created('2', 'Write the test'),
  ),
  // An older result without the structured part: the id comes from the text.
  L.tool(3, 'tc3', 'TaskCreate', { subject: 'Drop me' }),
  L.result(3, 'tc3', 'Task #3 created successfully: Drop me'),
  L.tool(4, 'tu1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }),
  L.answer(4, 'tu1', 'Updated task #1 status', updated('1', 'pending', 'in_progress')),
  L.tool(5, 'tu2', 'TaskUpdate', { taskId: '1', status: 'completed' }),
  L.answer(5, 'tu2', 'Updated task #1 status', updated('1', 'in_progress', 'completed')),
  L.tool(6, 'tu3', 'TaskUpdate', { taskId: '3', status: 'deleted' }),
  L.answer(6, 'tu3', 'Updated task #3 deleted', updated('3', 'pending', 'deleted')),
  L.tool(7, 'tu4', 'TaskUpdate', { taskId: '2', subject: 'Write the cart test' }),
  L.answer(7, 'tu4', 'Updated task #2 subject'),
  // A failed update changes nothing.
  L.tool(8, 'tu5', 'TaskUpdate', { taskId: '2', status: 'completed' }),
  L.answer(8, 'tu5', 'Task not found', { isError: true }),
];

const W = lines({ sessionId: TODOS, cwd: CWD });
const TODO_LINES = [
  W.typed(0, 'Fix the thing'),
  W.tool(1, 'w1', 'TodoWrite', {
    todos: [
      { content: 'Read the code', status: 'in_progress', activeForm: 'Reading the code' },
      { content: 'Fix it', status: 'pending', activeForm: 'Fixing it' },
    ],
  }),
  W.result(1, 'w1', 'Todos have been modified successfully.'),
  W.tool(5, 'w2', 'TodoWrite', {
    todos: [
      { content: 'Read the code', status: 'completed', activeForm: 'Reading the code' },
      { content: 'Fix it', status: 'in_progress', activeForm: 'Fixing it' },
      { content: 'Ship it', status: 'pending', activeForm: 'Shipping it' },
    ],
  }),
  W.result(5, 'w2', 'Todos have been modified successfully.'),
];

const S = lines({ sessionId: SNAPSHOT, cwd: CWD });
const SNAPSHOT_LINES = [
  S.typed(0, 'Carry on'),
  S.tool(1, 'sc1', 'TaskCreate', { subject: 'Old task' }),
  S.answer(1, 'sc1', 'Task #1 created successfully: Old task', created('1', 'Old task')),
  // A resumed session: Claude Code's list was emptied and refilled elsewhere.
  S.tool(9, 'sl1', 'TaskList', {}),
  S.answer(9, 'sl1', '#4 [in_progress] Teammate task', {
    toolUseResult: { tasks: [{ id: '4', subject: 'Teammate task', status: 'in_progress' }] },
  }),
];

const R = lines({ sessionId: RESTART, cwd: CWD });
const RESTART_LINES = [
  R.typed(0, 'Start'),
  R.tool(1, 'r1', 'TaskCreate', { subject: 'First list, one' }),
  R.answer(
    1,
    'r1',
    'Task #1 created successfully: First list, one',
    created('1', 'First list, one'),
  ),
  R.tool(2, 'r2', 'TaskCreate', { subject: 'First list, two' }),
  R.answer(
    2,
    'r2',
    'Task #2 created successfully: First list, two',
    created('2', 'First list, two'),
  ),
  // Resumed weeks later: Claude Code starts a new list, its ids from 1 again.
  R.typed(900, 'Carry on'),
  R.tool(901, 'r3', 'TaskCreate', { subject: 'Second list, one' }),
  R.answer(
    901,
    'r3',
    'Task #1 created successfully: Second list, one',
    created('1', 'Second list, one'),
  ),
];

let db: Db;
let app: ReturnType<typeof createApp>;

function transcript(id: string, values: unknown[]) {
  writeFileSync(join(DIR, `${id}.jsonl`), jsonl(values));
}

beforeAll(() => {
  db = open();
  mkdirSync(DIR, { recursive: true });
  transcript(TASKS, TASK_LINES);
  transcript(TODOS, TODO_LINES);
  transcript(SNAPSHOT, SNAPSHOT_LINES);
  transcript(RESTART, RESTART_LINES);
  for (const id of [TASKS, TODOS, LIVE, ENDED, SNAPSHOT, RESTART]) {
    store.ensureSession(db, id, { cwd: CWD });
  }
  db.update(t.sessions).set({ status: 'ended' }).run();
  db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, LIVE)).run();
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const plan = (id: string) =>
  sessionPlan(db, store.getSession(db, id)!, 'ready', join(CLAUDE, 'tasks'));

describe('the task list from TaskCreate and TaskUpdate', () => {
  test('creates, updates, renames and deletes tasks in order, with their times', () => {
    indexSession(db, TASKS, CWD);
    const p = plan(TASKS);
    expect(p.source).toBe('tasks');
    expect(p.progress).toEqual({ done: 1, total: 2 });
    expect(p.tasks).toEqual([
      {
        id: '1',
        subject: 'Fix totals',
        activeForm: 'Fixing totals',
        description: 'Round once, at checkout',
        state: 'completed',
        position: 1,
        createdAt: min(1),
        changedAt: min(5),
        startedAt: min(4),
        completedAt: min(5),
      },
      {
        id: '2',
        subject: 'Write the cart test',
        activeForm: 'Writing the test',
        description: null,
        state: 'pending',
        position: 2,
        createdAt: min(2),
        changedAt: min(2),
        startedAt: null,
        completedAt: null,
      },
    ]);
  });

  test('reading the transcript one line per step gives the same list', () => {
    const before = plan(TASKS).tasks;
    db.delete(t.activity).where(eq(t.activity.sessionId, TASKS)).run();
    db.delete(t.activityTasks).where(eq(t.activityTasks.sessionId, TASKS)).run();
    db.delete(t.transcripts).where(eq(t.transcripts.sessionId, TASKS)).run();
    indexSession(db, TASKS, CWD, { stepBytes: 1, stepMs: 1000, maxLine: 16 << 20 });
    expect(plan(TASKS).tasks).toEqual(before);
  });

  test('a TaskList answer replaces the list: tasks gone from it are dropped', () => {
    indexSession(db, SNAPSHOT, CWD);
    const p = plan(SNAPSHOT);
    expect(p.tasks.map((x) => [x.id, x.subject, x.state])).toEqual([
      ['4', 'Teammate task', 'in_progress'],
    ]);
    expect(p.tasks[0]?.startedAt).toBe(min(9));
  });
});

describe('a restarted list', () => {
  test('a task id seen before starts a new list: the old one is gone', () => {
    indexSession(db, RESTART, CWD);
    expect(plan(RESTART).tasks.map((x) => [x.position, x.id, x.subject])).toEqual([
      [1, '1', 'Second list, one'],
    ]);
  });
});

describe('the task list from TodoWrite', () => {
  test('each call replaces the list; items keep their times by their text', () => {
    indexSession(db, TODOS, CWD);
    const p = plan(TODOS);
    expect(p.source).toBe('todos');
    expect(p.progress).toEqual({ done: 1, total: 3 });
    expect(
      p.tasks.map((x) => [x.subject, x.state, x.createdAt, x.startedAt, x.completedAt]),
    ).toEqual([
      ['Read the code', 'completed', min(1), min(1), min(5)],
      ['Fix it', 'in_progress', min(1), min(5), null],
      ['Ship it', 'pending', min(5), null, null],
    ]);
  });
});

describe("Claude Code's task folder", () => {
  const folder = join(CLAUDE, 'tasks', `session-${LIVE.slice(0, 8)}`);

  beforeAll(() => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, '2.json'),
      JSON.stringify({ id: '2', subject: 'Second', status: 'pending', blocks: [] }),
    );
    writeFileSync(
      join(folder, '1.json'),
      JSON.stringify({ id: '1', subject: 'First', status: 'completed', activeForm: 'Doing it' }),
    );
    writeFileSync(
      join(folder, '3.json'),
      JSON.stringify({ id: '3', subject: 'Gone', status: 'deleted' }),
    );
    writeFileSync(join(folder, '.lock'), '');
    writeFileSync(join(folder, 'broken.json'), '{"id":');
    const ended = join(CLAUDE, 'tasks', ENDED);
    mkdirSync(ended, { recursive: true });
    writeFileSync(
      join(ended, '1.json'),
      JSON.stringify({ id: '1', subject: 'Stale', status: 'pending' }),
    );
  });

  test('is read for a running session whose transcript shows no list', () => {
    const p = plan(LIVE);
    expect(p.source).toBe('disk');
    expect(p.tasks.map((x) => [x.position, x.id, x.subject, x.state])).toEqual([
      [1, '1', 'First', 'completed'],
      [2, '2', 'Second', 'pending'],
    ]);
    expect(p.progress).toEqual({ done: 1, total: 2 });
  });

  test('is not read for an ended session', () => {
    expect(plan(ENDED)).toMatchObject({ tasks: [], progress: null, source: null });
  });
});

describe('the API', () => {
  test('GET /api/sessions/:id/plan answers the list; an unknown session is a 404', async () => {
    const res = await app.request(`/api/sessions/${TASKS}/plan`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PlanResponse;
    expect(body).toMatchObject({ sessionId: TASKS, state: 'ready', source: 'tasks' });
    expect(body.tasks.map((x) => x.subject)).toEqual(['Fix totals', 'Write the cart test']);
    expect((await app.request('/api/sessions/nope/plan')).status).toBe(404);
  });

  test('board cards carry done/total, null without a list', () => {
    const cards = store.listSessions(db);
    expect(cards.find((c) => c.id === TASKS)?.progress).toEqual({ done: 1, total: 2 });
    expect(cards.find((c) => c.id === TODOS)?.progress).toEqual({ done: 1, total: 3 });
    expect(cards.find((c) => c.id === ENDED)?.progress).toBeNull();
  });
});
