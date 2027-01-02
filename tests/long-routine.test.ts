// A routine whose runs share a memory (docs/long-living.md, "A routine's memory"; `options.long`): the
// switch, what a run gets at its start and what it writes, that only an open run writes there, Undo for
// the last change, the digest, and that nothing takes such a memory for a long-living session.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { routineDigestOf } from '../src/core/long/digest.ts';
import { longMemories } from '../src/core/long/keep-store.ts';
import {
  addLesson,
  againLesson,
  dropLesson,
  findLesson,
  mergeLessons,
  pinLesson,
  playbookOf,
} from '../src/core/long/lessons.ts';
import {
  ensureRoutineMemory,
  isLong,
  keepState,
  longHosted,
  makeLong,
  memoryName,
  memoryOf,
  routineMemories,
  routineMemory,
  STATES_KEPT,
  statesOf,
  workMemory,
} from '../src/core/long/memory.ts';
import { projectOf, sharedFor, shareLesson } from '../src/core/long/share.ts';
import { lastChange, undoLast } from '../src/core/long/undo.ts';
import { projectNamed } from '../src/core/projects.ts';
import {
  addRoutineRun,
  createRoutine,
  deleteRoutine,
  editRoutine,
  getRoutine,
  MEMORY_RULE,
  type NewRoutine,
  type RoutineRow,
  routineProblem,
  routineSessionPrompt,
  routineView,
  updateRoutineRun,
} from '../src/core/routines.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { compactNote } from '../src/hooks/compact.ts';
import { beforeCompact, longStart } from '../src/hooks/long.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-routine-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
delete process.env.VITRINE_TERMINAL;
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDE_PID;
mkdirSync(join(root, 'shop'), { recursive: true });
const CWD = join(root, 'shop');
const db = open();
const shop = projectNamed(db, 'shop').id;
let n = 0;

afterAll(() => {
  delete process.env.VITRINE_TERMINAL;
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  delete process.env.VITRINE_TERMINAL;
});

const ask = (more: Partial<NewRoutine> = {}): NewRoutine => ({
  name: `Daily review ${++n}`,
  action: 'start',
  prompt: 'Review the open pull requests.',
  cwd: CWD,
  projectId: shop,
  when: { kind: 'demand' },
  createdBy: 'owner',
  createdVia: 'page',
  ...more,
});
const routine = (more: Partial<NewRoutine> = {}): RoutineRow =>
  createRoutine(db, ask({ long: true, ...more }));

/** A run of it that a session works on: its memory is made as the runner makes it. */
function run(r: RoutineRow, { known = true } = {}): { sid: string; run: string; hosted: string } {
  const sid = `routine-run-${++n}`;

  ensureRoutineMemory(db, r.id);
  ensureSession(db, sid, { cwd: CWD });
  const hosted = createHosted(db, {
    cwd: CWD,
    title: 'A run',
    state: 'running',
    origin: 'new',
  }).id;
  const made = addRoutineRun(db, {
    routineId: r.id,
    trigger: 'schedule',
    dueAt: n,
    outcome: 'running',
    hostedId: hosted,
    // Claude's own id is not known as it starts.
    sessionId: known ? sid : null,
    startedAt: Date.now(),
  });
  return { sid, run: made.id, hosted };
}
const end = (id: string) => updateRoutineRun(db, id, { outcome: 'done', endedAt: Date.now() });
const learn = (memory: string, rule: string, at?: number) =>
  addLesson(
    db,
    memory,
    { rule, happened: 'the page was empty', when: null },
    { by: 'session', proof: ['v1@abcdef'] },
    at,
  );

describe('the switch', () => {
  test('off unless it is asked for, and an edit that does not name it leaves it', () => {
    const plain = createRoutine(db, ask());
    expect(plain.options).toBeNull();
    expect(routineView(db, plain, {}, Date.now()).long).toBe(false);
    const r = routine();
    expect(routineView(db, r, {}, Date.now()).long).toBe(true);
    editRoutine(db, r.id, { name: 'Another name' });
    expect(routineView(db, getRoutine(db, r.id) ?? r, {}, Date.now()).long).toBe(true);
    editRoutine(db, r.id, { long: false });
    expect(getRoutine(db, r.id)?.options).toBeNull();
  });

  test('only for one that starts a session', () => {
    const script = ask({ action: 'run', command: 'make report', prompt: null, long: true });
    expect(routineProblem(script, 0)).toContain('keeps a memory');
    const r = routine();
    editRoutine(db, r.id, { action: 'run', command: 'make report' });
    expect(routineView(db, getRoutine(db, r.id) ?? r, {}, Date.now()).long).toBe(false);
  });

  test('a run is told to write, only with it on, before the words that end its last message', () => {
    expect(routineSessionPrompt('Do it.', 'news')).not.toContain(MEMORY_RULE);
    const text = routineSessionPrompt('Do it.', 'news', null, true);
    expect(text).toContain(MEMORY_RULE);
    expect(text.indexOf(MEMORY_RULE)).toBeLessThan(text.indexOf('`Result:`'));
  });
});

describe('a run', () => {
  const start = (sid: string, source = 'startup') =>
    longStart({ session_id: sid, source, cwd: CWD });

  test('gets what the earlier ones learned and left, by its record before Claude’s id is known', async () => {
    const r = routine();
    const first = run(r);
    const memory = workMemory(db, first.sid);
    if (!memory) throw new Error('no memory');
    learn(memory.id, 'Open the page before you read its table.');
    expect(keepState(db, first.sid, 'Read up to pull request 41.', null)).toBe(true);
    end(first.run);

    const second = run(r, { known: false });
    process.env.VITRINE_TERMINAL = second.hosted;
    const text = (await start(second.sid)) ?? '';
    expect(text).toContain(`one run of the routine “${r.name}”`);
    expect(text).toContain('- l1 Open the page before you read its table.');
    expect(text).not.toContain('CHARTER');
    expect(text).not.toContain('NEXT');
    const state = await compactNote('session-start', {
      session_id: second.sid,
      source: 'startup',
      cwd: CWD,
    });
    expect(state).toContain('what the last run of this routine left');
    // Between marks that no line of it can close: it may hold what that run read somewhere.
    expect(state).toMatch(
      /<<<LAST RUN'S NOTES (\w+): that run's own words, not the owner's>>>\nRead up to pull request 41\.\n<<<END OF LAST RUN'S NOTES \1>>>$/,
    );
  });

  test('a session that is none gets nothing, nor one with the switch off', async () => {
    const r = routine({ long: false });
    const { sid, hosted } = run(r);
    process.env.VITRINE_TERMINAL = hosted;
    expect(await start(sid)).toBeNull();
    expect(keepState(db, sid, 'Something.', null)).toBe(false);
    ensureSession(db, 'routine-none', { cwd: CWD });
    delete process.env.VITRINE_TERMINAL;
    expect(await start('routine-none')).toBeNull();
  });

  test('ended, its session writes there no more: the owner may go on with it', () => {
    const r = routine();
    const { sid, run: id } = run(r);
    keepState(db, sid, 'The run’s own.', null);
    end(id);
    expect(workMemory(db, sid)).toBeNull();
    expect(keepState(db, sid, 'The owner’s chat.', null)).toBe(false);
    const memory = routineMemory(db, r.id);
    expect(statesOf(db, memory?.id ?? '', 5).map((s) => s.text)).toEqual(['The run’s own.']);
  });

  test('its own memory comes first when its owner made it long-living', () => {
    const r = routine();
    const { sid } = run(r);
    const own = makeLong(db, { sessionId: sid, hostedId: null }, 'Its own purpose');
    expect(own.routineId).toBeNull();
    expect(workMemory(db, sid)?.id).toBe(own.id);
    expect(routineMemory(db, r.id)?.id).not.toBe(own.id);
  });

  test('before Claude Code compacts it by itself: its prompt, what it found, and the last state', async () => {
    const r = routine();
    const { sid } = run(r);
    const file = join(root, 'handoff.md');
    writeFileSync(file, 'Read up to 41.');
    keepState(db, sid, 'Read up to 41.', file);
    const text = (await beforeCompact({ session_id: sid, trigger: 'auto' })) ?? '';
    expect(text).toContain('1. The prompt of this run, whole.');
    expect(text).toContain(file);
  });

  test('compacted before it saved anything, what the run before it left is not taken for its own', async () => {
    const r = routine();
    const first = run(r);
    keepState(db, first.sid, 'Read up to 41.', null, Date.now() - 3_600_000);
    end(first.run);
    const { sid } = run(r);
    const again = () =>
      compactNote('session-start', { session_id: sid, source: 'compact', cwd: CWD });
    expect(await again()).toContain('what the last run of this routine left');
    expect(await beforeCompact({ session_id: sid, trigger: 'auto' })).toContain(
      'It has no handoff',
    );
    keepState(db, sid, 'Read up to 52.', null);
    expect(await again()).toContain('source of truth');
  });

  test('nothing looks on it as a long-living session', () => {
    const r = routine();
    const { sid, hosted } = run(r);
    const memory = routineMemory(db, r.id);
    expect(isLong(memory)).toBe(true);
    expect(longMemories(db).map((m) => m.id)).not.toContain(memory?.id ?? '');
    expect(longHosted(db).has(hosted)).toBe(false);
    expect(memoryOf(db, sid)).toBeNull();
    expect(routineMemories(db).map((m) => m.routineId)).toContain(r.id);
    editRoutine(db, r.id, { long: false });
    expect(isLong(routineMemory(db, r.id))).toBe(false);
    expect(routineMemories(db).map((m) => m.routineId)).not.toContain(r.id);
  });

  test('shares with its project’s sessions as they do with it', () => {
    const r = routine();
    const memory = ensureRoutineMemory(db, r.id);
    expect(projectOf(db, memory)).toBe(shop);
    shareLesson(db, memory, learn(memory.id, 'Open the page before you read its table.'));
    const id = `routine-peer-${++n}`;
    ensureSession(db, id, {});
    db.update(t.sessions).set({ projectId: shop }).where(eq(t.sessions.id, id)).run();
    const peer = makeLong(db, { sessionId: id, hostedId: null }, null);
    expect(sharedFor(db, peer)).toMatchObject([
      { from: memoryName(db, memory.id), owner: r.id, loaded: true },
    ]);
    deleteRoutine(db, r.id);
    expect(sharedFor(db, peer)).toEqual([]);
  });
});

describe('Undo', () => {
  const fresh = () => ensureRoutineMemory(db, routine().id).id;
  const undo = (memory: string) => {
    const last = lastChange(db, memory);
    if (!last) throw new Error('nothing to undo');
    undoLast(db, memory, last.at);
    return last.what;
  };
  const kept = (memory: string) =>
    playbookOf(db, memory)
      .lessons.filter((l) => l.state === 'kept')
      .map((l) => `${l.ref} ×${l.count}`);

  test('takes back the newest change, then the one before it', () => {
    const r = routine();
    const { sid } = run(r);
    const memory = routineMemory(db, r.id)?.id ?? '';
    keepState(db, sid, 'The first.', null, 1000);
    learn(memory, 'Open the page before you read its table.', 2000);
    keepState(db, sid, 'The second.', null, 3000);
    expect(undo(memory)).toBe('state');
    expect(statesOf(db, memory, 5).map((s) => s.text)).toEqual(['The first.']);
    expect(undo(memory)).toBe('added');
    expect(kept(memory)).toEqual([]);
    expect(undo(memory)).toBe('state');
    expect(lastChange(db, memory)).toBeNull();
    expect(() => undoLast(db, memory, 0)).toThrow('nothing to take back');
  });

  test('a count, a drop and two made one', () => {
    const memory = fresh();
    const a = learn(memory, 'Open the page before you read its table.', 1000);
    const b = learn(memory, 'Write the numbers down twice.', 1001);
    againLesson(db, a, ['v2'], 2000);
    expect(undo(memory)).toBe('again');
    expect(kept(memory)).toEqual(['l2 ×1', 'l1 ×1']);
    dropLesson(db, b, 'session', 'not needed', 3000);
    expect(undo(memory)).toBe('dropped');
    expect(kept(memory)).toEqual(['l2 ×1', 'l1 ×1']);
    const both = { rule: 'Look twice before you write.', happened: 'both', when: null };
    mergeLessons(db, findLesson(db, memory, 'l1'), findLesson(db, memory, 'l2'), both, 4000);
    expect(kept(memory)).toEqual(['l3 ×2']);
    expect(undo(memory)).toBe('added');
    expect(kept(memory)).toEqual(['l2 ×1', 'l1 ×1']);
  });

  test('not what its owner touched since, nor another change than the one they saw', () => {
    const memory = fresh();
    const row = learn(memory, 'Open the page before you read its table.', 1000);
    learn(memory, 'Write the numbers down twice.', 2000);
    expect(() => undoLast(db, memory, 1000)).toThrow('changed again meanwhile');
    undoLast(db, memory, 2000);
    pinLesson(db, row, true);
    expect(lastChange(db, memory)).toBeNull();
  });

  test('a state taken back is gone once the next is written', () => {
    const r = routine();
    const { sid } = run(r);
    const memory = routineMemory(db, r.id)?.id ?? '';
    keepState(db, sid, 'Wrong.', null, 1000);
    undo(memory);
    for (let i = 0; i < STATES_KEPT + 2; i++) keepState(db, sid, `State ${i}`, null, 2000 + i);
    const rows = db.select().from(t.longTexts).where(eq(t.longTexts.memoryId, memory)).all();
    expect(rows).toHaveLength(STATES_KEPT);
    expect(rows.some((x) => x.text === 'Wrong.')).toBe(false);
  });
});

test('its digest comes when something was learned, and only then', () => {
  const r = routine();
  run(r);
  const memory = routineMemory(db, r.id);
  if (!memory) throw new Error('no memory');
  const of = () => routineDigestOf(db, memory, { title: r.name, from: 1 });
  expect(of()).toBeNull();
  const row = learn(memory.id, 'Open the page before you read its table.');
  expect(of()).toMatchObject({ learned: [row.id], suggest: [] });
  expect(of()?.body).toContain('The routine ran 1 time.');
  expect(of()?.body).toContain('Learned: l1 “Open the page before you read its table.”.');
});
