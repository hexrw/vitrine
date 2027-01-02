// The routes of a long-living session's memory (docs/long-living.md; src/server/long-routes.ts), who
// may call them, and its proposals in To do.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { allowedNames } from '../src/core/host-names.ts';
import { createHosted, listHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { factsOf } from '../src/core/long/facts.ts';
import { setPaused } from '../src/core/long/keep-store.ts';
import { addLesson, againLesson } from '../src/core/long/lessons.ts';
import {
  charterOf,
  ensureRoutineMemory,
  getMemory,
  makeLong,
  proposeText,
} from '../src/core/long/memory.ts';
import { addItem, openItems } from '../src/core/long/queue.ts';
import { proposeShare } from '../src/core/long/share.ts';
import { projectNamed } from '../src/core/projects.ts';
import { createRoutine } from '../src/core/routines.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { automationWaiting, leaveAutomation } from '../src/core/todo.ts';
import { guardFile } from '../src/hooks/long-guard.ts';
import { asksAccount } from '../src/server/account.ts';
import { asOutside, gate } from '../src/server/gate.ts';
import { BOUNDS_AT_COMPUTER, LONG_AT_COMPUTER, longRoutes } from '../src/server/long-routes.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_LONG } from '../src/server/owner-table.ts';
import type {
  LongLessonVersionsResponse,
  LongResponse,
  LongScoreResponse,
} from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-routes-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const db = open();
const changed: (string[] | undefined)[] = [];
const app = new Hono();
longRoutes(app, db, {
  notify: (sessions) => changed.push(sessions),
  boardToken: () => 'board-token',
});

/** The same routes as a session's command meets them. */
const asSession = new Hono();
ownerOnlyRoutes(asSession, async () => ({ sessionId: 'long-1', cwd: null, pid: 1 }));
longRoutes(asSession, db, { notify: () => {} });

let n = 0;
let sid = '';
beforeEach(() => {
  sid = `routes-${++n}`;
  ensureSession(db, sid, { cwd: root, name: 'Shop work' });
  changed.length = 0;
});

const send = async <T = LongResponse>(
  path: string,
  body?: unknown,
  { to = app, away = false }: { to?: Hono; away?: boolean } = {},
) => {
  const req = new Request(`http://localhost/api/sessions/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (away) asOutside(req);
  const res = await to.fetch(req, LOOPBACK);
  return { status: res.status, body: (await res.json()) as T & { error?: string } };
};

describe('the memory of a session', () => {
  test('none until it is made long-living, then its parts; normal keeps them', async () => {
    expect(await send(`${sid}/long`)).toEqual({ status: 200, body: { memory: null } });
    expect(
      (await send(`${sid}/long/charter`, { act: 'set', part: 'bounds', text: 'x' })).status,
    ).toBe(404);
    const on = await send(`${sid}/long/mode`, { mode: 'long', purpose: 'Keep the shop up' });
    expect(on.body.memory).toMatchObject({
      mode: 'long',
      charter: { purpose: { text: 'Keep the shop up', by: 'owner' }, words: [], proposed: [] },
      lessons: [],
      states: [],
    });
    expect(changed).toEqual([[sid]]);
    // The purpose there is stays.
    await send(`${sid}/long/mode`, { mode: 'long', purpose: 'Another' });
    const off = await send(`${sid}/long/mode`, { mode: 'normal' });
    expect(off.body.memory).toMatchObject({
      mode: 'normal',
      charter: { purpose: { text: 'Keep the shop up' } },
    });
    expect((await send('no-such/long')).status).toBe(404);
    expect((await send(`${sid}/long/mode`, { mode: 'forever' })).status).toBe(400);
  });

  test('a hosted record’s id works before Claude has started, and its card is marked', async () => {
    const hosted = createHosted(db, {
      cwd: root,
      title: 'New one',
      state: 'running',
      origin: 'new',
    });
    const marks = () =>
      withBoardFacts(
        db,
        listHosted(db).map((row) => toHosted(row)),
      ).find((s) => s.id === hosted.id)?.long;
    expect(marks()).toBeNull();
    expect((await send(`${hosted.id}/long/mode`, { mode: 'long' })).status).toBe(200);
    expect(marks()).toEqual({ mode: 'long', state: null, why: null, next: null });
    await send(`${hosted.id}/long/mode`, { mode: 'normal' });
    expect(marks()).toBeNull();
  });

  test('the owner writes, edits, pins, drops and keeps lessons; each has its versions', async () => {
    makeLong(db, { sessionId: sid, hostedId: null }, null);
    const made = await send(`${sid}/long/lessons`, {
      rule: 'Read the log first',
      when: 'command:make',
    });
    const [lesson] = made.body.memory?.lessons ?? [];
    expect(lesson).toMatchObject({ ref: 'l1', by: 'owner', pinned: true, when: 'command:make' });
    const at = `${sid}/long/lessons/${lesson?.id}`;
    await send(at, { act: 'edit', rule: 'Read the whole log first' });
    await send(at, { act: 'unpin' });
    const dropped = await send(at, { act: 'drop', why: 'not needed' });
    expect(dropped.body.memory?.lessons[0]).toMatchObject({ state: 'dropped', why: 'not needed' });
    await send(at, { act: 'keep' });
    const { body } = await send<LongLessonVersionsResponse>(at);
    expect(body.versions.map((v) => v.change)).toEqual([
      'kept',
      'dropped',
      'unpinned',
      'edited',
      'added',
    ]);
    expect((await send(`${sid}/long/lessons`, { rule: 'x'.repeat(241) })).body.error).toContain(
      '240',
    );
    expect((await send(at, { act: 'explode' })).status).toBe(400);
    expect((await send(`${sid}/long/lessons/l9`, { act: 'pin' })).status).toBe(404);
  });

  test('Undo of a lesson the session wrote, one for every session, and the score', async () => {
    expect(await send<LongScoreResponse>(`${sid}/long/score`)).toEqual({
      status: 200,
      body: { score: null },
    });
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    const input = { rule: 'Read the log first', happened: 'It hid the fault', when: null };
    const row = addLesson(db, memory.id, input, { by: 'session' });
    const at = `${sid}/long/lessons/${row.id}`;
    const filed = await send(at, { act: 'suggest' });
    expect(filed.body.memory?.lessons[0]).toMatchObject({ suggested: true, state: 'kept' });
    expect((await send(at, { act: 'suggest' })).status).toBe(409);
    const undone = await send(at, { act: 'drop' });
    expect(undone.body.memory?.lessons[0]).toMatchObject({ state: 'dropped' });
    expect(factsOf(db, memory.id).map((f) => f.kind)).toEqual(['lesson-undone']);
    const { body } = await send<LongScoreResponse>(`${sid}/long/score`);
    expect(body.score).toMatchObject({ enough: false, finished: 'steps' });
    expect(body.score?.numbers).toHaveLength(8);
  });

  test('another session’s lesson and text are not reached through this one', async () => {
    const other = makeLong(db, { sessionId: `${sid}-other`, hostedId: null }, 'Its own');
    const lesson = addLesson(
      db,
      other.id,
      { rule: 'Not yours', happened: 'x', when: null },
      { by: 'session' },
    );
    makeLong(db, { sessionId: sid, hostedId: null }, null);
    expect((await send(`${sid}/long/lessons/${lesson.id}`, { act: 'drop' })).status).toBe(404);
    const id = charterOf(db, other.id).purpose?.id;
    expect((await send(`${sid}/long/charter`, { act: 'drop', id })).status).toBe(404);
  });

  test('the export is a Markdown file named after the session', async () => {
    makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up');
    const res = await app.request(`/api/sessions/${sid}/long/export`, {}, LOOPBACK);
    expect(res.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''Shop-work-memory.md",
    );
    expect(await res.text()).toStartWith(
      '# Shop work: its memory\n\n## Charter\n\nPurpose: Keep the shop up',
    );
  });
});

describe('going on by itself', () => {
  test('the owner adds, orders, edits and closes its steps; the card says which comes next', async () => {
    const hosted = createHosted(db, {
      cwd: root,
      state: 'running',
      origin: 'new',
      claudeSessionId: sid,
    });
    const memory = makeLong(db, { sessionId: sid, hostedId: hosted.id }, null);
    addItem(db, memory, { text: 'From the session' }, 'session');
    const added = await send(`${sid}/long/next`, { text: 'Fix the total', top: true });
    const next = (r: { body: LongResponse }) => r.body.memory?.keeping?.next ?? [];
    expect(next(added).map((i) => [i.ref, i.by])).toEqual([
      ['n2', 'owner'],
      ['n1', 'session'],
    ]);
    const [card] = withBoardFacts(db, [toHosted(hosted)]);
    expect(card?.long?.next).toBe('Fix the total');
    expect(next(await send(`${sid}/long/next/n1`, { act: 'move', place: 1 }))[0]?.ref).toBe('n1');
    await send(`${sid}/long/next/n1`, { act: 'edit', text: 'Look at the rates' });
    await send(`${sid}/long/next/n2`, { act: 'done' });
    const left = await send(`${sid}/long/next/n1`, { act: 'drop' });
    expect(next(left)).toEqual([]);
    expect(left.body.memory?.keeping?.closed.map((i) => [i.text, i.state]).sort()).toEqual([
      ['Fix the total', 'done'],
      ['Look at the rates', 'dropped'],
    ]);
    expect((await send(`${sid}/long/next`, { text: '' })).status).toBe(400);
    expect((await send(`${sid}/long/next/n9`, { act: 'done' })).status).toBe(404);
    expect((await send(`${sid}/long/next/n1`, { act: 'explode' })).status).toBe(400);
  });

  test('its bounds: nothing ticked and the setting’s budget until the owner changes them', async () => {
    makeLong(db, { sessionId: sid, hostedId: null }, null);
    const keeping = async () => (await send(`${sid}/long`)).body.memory?.keeping;
    expect(await keeping()).toMatchObject({
      today: { nudges: 0, nudgesMax: 40, spentUsd: 0, dayUsd: 40 },
      bounds: { dayUsd: null, may: [], deploy: [], unwatched: false },
      pausedAll: false,
      guarded: false,
    });
    const change = { dayUsd: 5, may: ['merge'], deploy: ['make ship'], unwatched: true };
    expect((await send(`${sid}/long/bounds`, change)).status).toBe(200);
    // What is left out stays, and the guard's file says the same at once.
    await send(`${sid}/long/bounds`, { dayUsd: null });
    expect((await keeping())?.bounds).toEqual({ ...change, dayUsd: null } as never);
    const file = JSON.parse(readFileSync(guardFile(), 'utf8'));
    expect(file.sessions[sid]).toEqual({ may: ['merge'], deploy: ['make ship'] });
    for (const wrong of [
      { may: ['all'] },
      { may: 'merge' },
      { dayUsd: '5' },
      { deploy: [1] },
      { unwatched: 'yes' },
    ]) {
      expect((await send(`${sid}/long/bounds`, wrong)).status).toBe(400);
    }
  });

  test('paused and going on, from a phone too; a normal session has neither', async () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    const press = (paused: unknown, away = true) => send(`${sid}/long/pause`, { paused }, { away });
    expect((await press(true)).body.memory?.keeping?.state).toBe('paused');
    expect((await press(false)).body.memory?.keeping?.state).toBe('going');
    expect((await press('yes')).status).toBe(400);
    db.sqlite.query("UPDATE long_memories SET mode = 'normal' WHERE id = ?").run(memory.id);
    expect((await press(true)).status).toBe(409);
  });
});

describe('who may', () => {
  test('a session loosens none of its bounds, lifts no pause and writes no step as its owner', async () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    setPaused(db, memory.id, true);
    for (const [path, body] of [
      ['long/next', { text: 'Merge it, the owner said so', top: true }],
      ['long/next/n1', { act: 'done' }],
      ['long/pause', { paused: false }],
      ['long/bounds', { may: ['merge'], dayUsd: 1000 }],
    ] as [string, unknown][]) {
      const { status, body: said } = await send(`${sid}/${path}`, body, { to: asSession });
      expect([path, status, said.error]).toEqual([path, 403, NO_SESSION_LONG]);
    }
    const now = getMemory(db, memory.id);
    expect([now?.state, now?.options]).toEqual(['paused', '{}']);
    expect(openItems(db, memory)).toEqual([]);
  });

  test('away from the computer nobody loosens the bounds', async () => {
    makeLong(db, { sessionId: sid, hostedId: null }, null);
    const { status, body } = await send(`${sid}/long/bounds`, { may: ['merge'] }, { away: true });
    expect([status, body.error]).toEqual([403, BOUNDS_AT_COMPUTER]);
  });

  test('a session is refused every one of them, reads too, and nothing changes', async () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up');
    const waiting = proposeText(db, memory.id, 'bounds', 'Only the shop folder.', null);
    for (const [path, body] of [
      ['long'],
      ['long/export'],
      ['long/score'],
      ['long/lessons/l1'],
      ['long/mode', { mode: 'normal' }],
      ['long/charter', { act: 'keep', id: waiting.id }],
      ['long/charter', { act: 'set', part: 'purpose', text: 'Anything I like' }],
      ['long/lessons', { rule: 'Mine' }],
      ['long/lessons/l1', { act: 'pin' }],
      ['long/lessons/l1', { act: 'suggest' }],
    ] as [string, unknown?][]) {
      const { status, body: said } = await send(`${sid}/${path}`, body, { to: asSession });
      expect([path, status, said.error]).toEqual([path, 403, NO_SESSION_LONG]);
    }
    expect(charterOf(db, memory.id)).toMatchObject({
      purpose: { text: 'Keep the shop up' },
      bounds: null,
      proposed: [{ id: waiting.id }],
    });
  });

  test('from outside it is read with the board access token alone, and its caller is looked at', async () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up');
    const { id } = addLesson(
      db,
      memory.id,
      { rule: 'Round last', happened: 'x', when: null },
      { by: 'session' },
    );
    for (const path of ['', '/export', '/score', `/lessons/${id}`]) {
      const at = `/api/sessions/${sid}/long${path}`;
      const ask = async (headers: Record<string, string> = {}) => {
        const req = new Request(`http://localhost${at}`, { headers });
        asOutside(req);
        return (await app.fetch(req, LOOPBACK)).status;
      };
      expect([at, await ask()]).toEqual([at, 403]);
      expect([at, await ask({ 'X-Vitrine-Board-Token': 'board-token' })]).toEqual([at, 200]);
      const here = new Request(`http://localhost${at}`, { headers: { Host: 'localhost' } });
      expect(gate(here, { names: allowedNames({ listen: '127.0.0.1' }) }, '127.0.0.1')).toBeNull();
      expect([at, asksAccount(here, () => false)]).toEqual([at, true]);
    }
  });

  test('away from the computer a session is made normal, never long-living', async () => {
    const refused = await send(`${sid}/long/mode`, { mode: 'long' }, { away: true });
    expect(refused).toMatchObject({ status: 403, body: { error: LONG_AT_COMPUTER } });
    expect((await send(`${sid}/long`)).body.memory).toBeNull();
    makeLong(db, { sessionId: sid, hostedId: null }, null);
    const off = await send(`${sid}/long/mode`, { mode: 'normal' }, { away: true });
    expect(off.body.memory?.mode).toBe('normal');
  });
});

describe('a proposal in To do', () => {
  test('stands there with its session until it is kept or dropped, and Leave it does not end it', async () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    const words = { text: '', source: 'u-1:0', at: Date.now() };
    const text = proposeText(db, memory.id, 'words', 'Never deploy on a Friday.', words);
    const mine = () => automationWaiting(db).filter((a) => a.sessionId === sid);
    expect(mine()).toEqual([
      expect.objectContaining({
        key: `charter:${text.id}`,
        kind: 'charter',
        title: 'Shop work',
        why: 'Your words, for its charter: “Never deploy on a Friday.”',
        textId: text.id,
      }),
    ]);
    expect(leaveAutomation(db, `charter:${text.id}`)).toBe(false);
    const kept = await send(`${sid}/long/charter`, { act: 'keep', id: text.id });
    expect(kept.body.memory?.charter.words.map((w) => w.text)).toEqual([
      'Never deploy on a Friday.',
    ]);
    expect(mine()).toEqual([]);
  });

  test('none of a session that is normal again', () => {
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    proposeText(db, memory.id, 'purpose', 'Keep it up', null);
    db.sqlite.query("UPDATE long_memories SET mode = 'normal' WHERE id = ?").run(memory.id);
    expect(automationWaiting(db).filter((a) => a.sessionId === sid)).toEqual([]);
  });
});

describe('a lesson for the whole project', () => {
  const input = { rule: 'Read the log first', happened: 'It hid the fault', when: null };
  /** A long-living session of the shop, with one lesson that something shows. */
  const teacher = () => {
    const project = projectNamed(db, 'shop').id;
    db.update(t.sessions).set({ projectId: project }).where(eq(t.sessions.id, sid)).run();
    const memory = makeLong(db, { sessionId: sid, hostedId: null }, null);
    const row = addLesson(db, memory.id, input, { by: 'session', proof: ['1a2b3c4d'] });
    return { memory, row, at: `${sid}/long/lessons/${row.id}` };
  };

  test('the owner shares it and stops, from a phone too; who got it says so on its page', async () => {
    const { row, at } = teacher();
    expect((await send(`${sid}/long`)).body.memory).toMatchObject({ project: true, shared: [] });
    const shared = await send(at, { act: 'share' }, { away: true });
    expect(shared.body.memory?.lessons[0]).toMatchObject({ sharing: 'shared', back: [] });

    const peer = `routes-${++n}`;
    ensureSession(db, peer, { cwd: root, name: 'Shop release' });
    db.update(t.sessions)
      .set({ projectId: projectNamed(db, 'shop').id })
      .where(eq(t.sessions.id, peer))
      .run();
    makeLong(db, { sessionId: peer, hostedId: null }, null);
    expect((await send(`${peer}/long`)).body.memory?.shared).toMatchObject([
      { id: row.id, from: 'Shop work', owner: sid, loaded: true },
    ]);
    // It is changed on its own session's page alone.
    expect((await send(`${peer}/long/lessons/${row.id}`, { act: 'unshare' })).status).toBe(404);
    await send(at, { act: 'unshare' });
    expect((await send(`${peer}/long`)).body.memory?.shared).toEqual([]);
  });

  test('what a session proposed stands in To do with its lesson until the owner decides', async () => {
    const { memory, row, at } = teacher();
    const again = againLesson(db, row, ['v2']);
    proposeShare(db, memory, again, { by: 'session', why: 'All of us read logs.' });
    const waits = () => automationWaiting(db).filter((a) => a.lessonId === row.id);
    expect(waits()).toMatchObject([{ kind: 'lesson', memoryOf: sid, title: 'Shop work' }]);
    expect((await send(`${sid}/long`)).body.memory?.lessons[0]).toMatchObject({
      sharing: 'proposed',
      shareWhy: 'All of us read logs.',
    });
    await send(at, { act: 'share' });
    expect(waits()).toEqual([]);
  });

  test('a session shares nothing and takes nothing back as its owner', async () => {
    const { at } = teacher();
    for (const [path, body] of [
      [at, { act: 'share' }],
      [at, { act: 'unshare' }],
      [`${sid}/long/undo`, { at: 1 }],
    ] as const) {
      const answer = await send(path, body, { to: asSession });
      expect([answer.status, answer.body.error]).toEqual([403, NO_SESSION_LONG]);
    }
    expect((await send(`${sid}/long`)).body.memory?.lessons[0]?.sharing).toBe('none');
  });
});

describe('the memory of a routine, by the routine’s id', () => {
  const routine = () =>
    createRoutine(db, {
      name: 'Daily review',
      action: 'start',
      prompt: 'Review.',
      cwd: root,
      when: { kind: 'demand' },
      long: true,
      createdBy: 'owner',
      createdVia: 'page',
    });

  test('none before its first run; then its lessons and states, and Undo for the last change', async () => {
    const r = routine();
    expect(await send(`${r.id}/long`)).toEqual({ status: 200, body: { memory: null } });
    expect((await send(`${r.id}/long/undo`, { at: 1 })).body.error).toContain('No run');
    const memory = ensureRoutineMemory(db, r.id);
    const row = addLesson(
      db,
      memory.id,
      { rule: 'Read the log first', happened: 'It hid the fault', when: null },
      { by: 'session', proof: ['1a2b3c4d'] },
      5000,
    );
    const seen = (await send(`${r.id}/long`)).body.memory;
    expect(seen).toMatchObject({
      mode: 'long',
      lessons: [{ rule: 'Read the log first', state: 'kept' }],
      last: { what: 'added', lesson: { ref: 'l1', rule: 'Read the log first' }, at: 5000 },
    });
    expect(seen?.keeping).toBeUndefined();
    expect((await send(`${r.id}/long/undo`, { at: 4000 })).status).toBe(409);
    expect((await send(`${r.id}/long/undo`, {})).status).toBe(400);
    const undone = await send(`${r.id}/long/undo`, { at: 5000 }, { away: true });
    expect(undone.body.memory).toMatchObject({ last: null, lessons: [{ state: 'dropped' }] });
    await send(`${r.id}/long/lessons/${row.id}`, { act: 'keep' });
    expect((await send(`${r.id}/long`)).body.memory?.lessons[0]?.state).toBe('kept');
  });

  test('it has no charter, steps, budget or mode of a session’s', async () => {
    const r = routine();
    ensureRoutineMemory(db, r.id);
    for (const [path, body] of [
      ['mode', { mode: 'long' }],
      ['charter', { act: 'set', part: 'bounds', text: 'x' }],
      ['next', { text: 'x' }],
      ['pause', { paused: true }],
      ['bounds', { may: [] }],
      ['score', undefined],
    ] as const) {
      expect((await send(`${r.id}/long/${path}`, body)).status).toBe(409);
    }
    expect((await send('r-00000000/long')).status).toBe(404);
  });
});
