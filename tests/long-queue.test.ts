// What a long-living session has left to do and what happened to it (docs/long-living.md;
// src/core/long/queue.ts, keep-store.ts): the steps with their order and what holds them, how it
// stands, the owner's bounds, its events, and its nudges' runs kept apart from scheduled work.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { idleRule } from '../src/core/lifecycle.ts';
import {
  addEvent,
  createNudge,
  EVENTS_KEPT_MS,
  eventsOf,
  failedTurns,
  goingHosted,
  heldWakes,
  noteFailure,
  noteFixed,
  openNudge,
  optionsOf,
  ownSpend,
  setOptions,
  setPaused,
  setWord,
  turnEnd,
} from '../src/core/long/keep-store.ts';
import { getMemory, LongError, type MemoryRow, makeLong } from '../src/core/long/memory.ts';
import {
  addItem,
  closedItems,
  closeItem,
  editItem,
  findItem,
  holdItem,
  moveItem,
  openItems,
  provenSince,
  startItem,
} from '../src/core/long/queue.ts';
import { closeRecord, createRecord } from '../src/core/records.ts';
import {
  addRun,
  createWake,
  deliver,
  openRuns,
  runsSince,
  setSince,
} from '../src/core/schedule-store.ts';
import { getSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { sessionTells, takeTask, waitingFor } from '../src/core/team-messages.ts';
import { changeMembers, createTeam, sessionSays } from '../src/core/teams.ts';
import { comingFrom, hostedWorking } from '../src/server/awake/keeper.ts';
import { QUEUE_MAX, STEP_MAX } from '../src/shared/long-keep.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-queue-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const T0 = new Date(2026, 2, 2, 12).getTime();
let count = 0;
let sid = '';
let hosted = '';
let memory: MemoryRow;
beforeEach(() => {
  sid = `queue-${++count}`;
  ensureSession(db, sid, { cwd: root, name: 'Shop work' });
  hosted = createHosted(db, {
    cwd: root,
    state: 'running',
    origin: 'new',
    claudeSessionId: sid,
  }).id;
  memory = makeLong(db, { sessionId: sid, hostedId: hosted }, 'Keep the shop up');
});

const refs = () => openItems(db, memory, T0).map((i) => i.ref);
const add = (text: string, more = {}) => addItem(db, memory, { text, ...more }, 'session', T0);
const row = (ref: string) => findItem(db, memory, ref);
const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof LongError) return error.message;
    throw error;
  }
  return '';
};

describe('the steps', () => {
  test('keep their order; the owner’s goes on top, any can be moved', () => {
    for (const text of ['One', 'Two', 'Three']) add(text);
    expect(addItem(db, memory, { text: 'First of all', top: true }, 'owner', T0)).toMatchObject({
      ref: 'n4',
      by: 'owner',
      state: 'open',
    });
    expect(refs()).toEqual(['n4', 'n1', 'n2', 'n3']);
    moveItem(db, row('n3'), 2, T0);
    expect(refs()).toEqual(['n4', 'n3', 'n1', 'n2']);
    moveItem(db, row('n4'), 99, T0);
    expect(refs()).toEqual(['n3', 'n1', 'n2', 'n4']);
  });

  test('one is started at a time; a closed one stays closed and shows what it proved', () => {
    add('One');
    add('Two');
    startItem(db, row('n1'), T0);
    startItem(db, row('n2'), T0);
    expect(openItems(db, memory, T0).map((i) => i.state)).toEqual(['open', 'doing']);
    closeItem(db, row('n2'), { state: 'done', proof: 'v3' }, T0 + 5);
    closeItem(db, row('n1'), { state: 'dropped', why: 'not needed' }, T0 + 6);
    expect(closedItems(db, memory).map((i) => [i.ref, i.state, i.proof ?? i.why])).toEqual([
      ['n1', 'dropped', 'not needed'],
      ['n2', 'done', 'v3'],
    ]);
    expect(refusal(() => startItem(db, row('n1')))).toContain('dropped already');
    expect(provenSince(db, memory.id, T0)).toBe(true);
    expect(provenSince(db, memory.id, T0 + 6)).toBe(false);
  });

  test('one that waits for a question is held until it is answered', () => {
    const q = createRecord(db, sid, { kind: 'question', text: 'Which tax rule?' }, 'agent');
    add('Fix the total', { waits: `q${q?.position}` });
    expect(openItems(db, memory, T0)[0]?.held).toBe('owner');
    closeRecord(db, String(q?.id), { state: 'answered', answer: 'The second' }, 'owner');
    expect(openItems(db, memory, T0)[0]?.held).toBeNull();
    expect(refusal(() => add('Another', { waits: `q${q?.position}` }))).toContain('not open');
    expect(refusal(() => add('Another', { waits: 'v1' }))).toContain('question or an action item');
  });

  test('one that waits for a teammate’s task is held until its done, also when the next one follows', () => {
    const other = (title: string) =>
      createHosted(db, { cwd: root, state: 'running', origin: 'new', title }).id;
    const [mate, stranger] = [other('Tax rates'), other('Docs')];
    const owner = { by: 'owner', move: false, most: 12 } as const;
    const team = createTeam(db, { name: 'Shop', lead: hosted, members: [hosted, mate] }, owner);
    const me = { hostedId: hosted, sessionId: sid, title: 'Shop work' };
    const its = { hostedId: mate, sessionId: null, title: 'Tax rates' };
    const ref = `team:${mate.slice(0, 8)}`;
    const give = (text: string, at: number, more = false) =>
      sessionTells(db, me, { hostedId: mate }, text, { day: 60, task: true, add: more }, at);
    const taken = (at: number) => {
      const rows = waitingFor(db, mate);
      db.sqlite.run("UPDATE team_messages SET state = 'typed' WHERE id = ?", [rows[0]?.id ?? '']);
      takeTask(db, rows.slice(0, 1), at);
    };
    const held = () => openItems(db, memory, T0).map((i) => i.held);

    expect(refusal(() => add('Ship it', { waits: ref }))).toContain('has no open task');
    expect(refusal(() => add('Ship it', { waits: `team:${stranger.slice(0, 8)}` }))).toContain(
      'no one teammate',
    );
    // From the moment it is given, though it was not typed yet.
    give('Write the rates', T0);
    expect(add('Ship it', { waits: `team:${mate}` })).toMatchObject({ waits: ref, held: 'team' });
    taken(T0 + 1);
    expect(held()).toEqual(['team']);
    sessionSays(db, its, 'blocked', 'July is missing', T0 + 2);
    expect(held()).toEqual(['team']);
    // Another task stands behind it: the first done is not the last.
    give('Check the rates', T0 + 3, true);
    sessionSays(db, its, 'done', 'Written', T0 + 4);
    expect(held()).toEqual(['team']);
    taken(T0 + 5);
    sessionSays(db, its, 'done', 'Checked', T0 + 6);
    expect(held()).toEqual([null]);
    give('Something else', T0 + 7);
    taken(T0 + 8);
    expect(held()).toEqual([null]);
    // It left the team: nobody is left to say done.
    holdItem(db, memory, row('n1'), { waits: ref, until: null }, T0 + 9);
    expect(held()).toEqual(['team']);
    changeMembers(db, team, { remove: [mate] }, owner);
    expect(held()).toEqual([null]);
  });

  test('one that waits for a time is held until then', () => {
    add('Look at the numbers');
    holdItem(db, memory, row('n1'), { waits: null, until: T0 + 60_000 }, T0);
    expect(openItems(db, memory, T0)[0]?.held).toBe('time');
    expect(openItems(db, memory, T0 + 60_000)[0]?.held).toBeNull();
    expect(
      refusal(() => holdItem(db, memory, row('n1'), { waits: null, until: T0 - 1 }, T0)),
    ).toContain('still to come');
  });

  test('is kept as words alone: no character of it is a key where it is typed', () => {
    expect(add('Look\u001b[201~\u0015 at\tit').text).toBe('Look[201~ at it');
    expect(refusal(() => add('\u001b\u0003'))).toContain('needs words');
  });

  test('refuses an empty, a repeated, a long and a secret one, one too many, and another’s', () => {
    add('One');
    expect(refusal(() => add('  '))).toContain('needs words');
    expect(refusal(() => add('One'))).toContain('already');
    expect(refusal(() => add('x'.repeat(STEP_MAX + 1)))).toContain(`${STEP_MAX}`);
    expect(refusal(() => editItem(db, row('n1'), `ghp_${'a1B2'.repeat(9)}`))).toContain('secret');
    for (let i = 2; i <= QUEUE_MAX; i++) add(`Step ${i}`);
    expect(refusal(() => add('One more'))).toContain(`${QUEUE_MAX}`);
    const other = makeLong(db, { sessionId: null, hostedId: 'other' }, null);
    expect(refusal(() => findItem(db, other, 'n1'))).toContain('No step');
  });
});

describe('how it stands', () => {
  test('of two that decide from the same state, one does', () => {
    expect(setWord(db, memory, 'going', null, T0)).toBe(true);
    expect(setWord(db, memory, 'stopped', 'budget', T0)).toBe(false);
    const now = getMemory(db, memory.id) as MemoryRow;
    expect(setWord(db, now, 'stopped', 'budget', T0)).toBe(true);
    expect(goingHosted(db).has(hosted)).toBe(false);
  });

  test('the owner pauses it, and has it go on, from a stop too', () => {
    setPaused(db, memory.id, true, T0);
    expect(getMemory(db, memory.id)?.state).toBe('paused');
    setPaused(db, memory.id, false, T0 + 1);
    expect(getMemory(db, memory.id)?.state).toBe('going');
    expect(goingHosted(db).has(hosted)).toBe(true);
    setWord(db, getMemory(db, memory.id) as MemoryRow, 'stopped', 'no-progress', T0 + 2);
    setPaused(db, memory.id, false, T0 + 3);
    expect(getMemory(db, memory.id)?.state).toBe('going');
  });

  test('its bounds: nothing ticked, the setting’s budget, and what is not understood is not ticked', () => {
    expect(optionsOf(memory)).toEqual({ dayUsd: null, may: [], deploy: [], unwatched: false });
    const set = setOptions(db, memory, { may: ['merge', 'merge'], deploy: [' make   deploy '] });
    expect(optionsOf(set)).toMatchObject({ may: ['merge'], deploy: ['make deploy'] });
    expect(optionsOf(setOptions(db, set, { dayUsd: 5 }))).toMatchObject({
      dayUsd: 5,
      may: ['merge'],
    });
    expect(refusal(() => setOptions(db, set, { dayUsd: -1 }))).toContain('budget');
    expect(optionsOf({ options: '{"may":["all","merge"],"unwatched":"yes"}' })).toMatchObject({
      may: ['merge'],
      unwatched: false,
    });
    expect(optionsOf({ options: 'broken' }).may).toEqual([]);
  });
});

describe('while it is about to go on', () => {
  test('the idle rule leaves it running; the computer stays awake for it where the setting says', () => {
    const idle = {
      state: 'running',
      status: 'idle',
      keepAwake: false,
      archived: false,
      touchedAt: 0,
      outputAt: null,
      draft: '',
      background: null,
    } as const;
    expect(idleRule(idle, T0, 60_000)).toEqual({ sleep: true });
    expect(idleRule({ ...idle, goesOn: true }, T0, 60_000)).toEqual({
      sleep: false,
      why: 'goes-on',
    });
    const counted = (keepAwakeLong: boolean) =>
      comingFrom(db, { ...getSettings(db), keepAwakeLong }, T0).longWaiting;
    const before = counted(true);
    const working = hostedWorking(db, new Map());
    setWord(db, memory, 'going', 'just-ended', T0);
    expect(counted(true)).toBe(before + 1);
    // It is no working session, and without the setting it does not count at all.
    expect(hostedWorking(db, new Map())).toBe(working);
    expect(getSettings(db).keepAwakeLong).toBe(false);
    expect(counted(false)).toBe(0);
    setWord(db, getMemory(db, memory.id) as MemoryRow, 'waiting', 'nothing-left', T0);
    expect(counted(true)).toBe(before);
  });

  test('its own wake-ups are held while it is paused, or a bound stopped it, and no other stop', () => {
    const held = () => heldWakes(db, T0).get(hosted);
    expect(held()).toBeUndefined();
    setPaused(db, memory.id, true, T0);
    expect(held()).toBe('paused');
    setPaused(db, memory.id, false, T0);
    const stop = (why: string) => {
      db.sqlite
        .query("UPDATE long_memories SET state = 'stopped', stopped_why = ? WHERE id = ?")
        .run(why, memory.id);
      return held();
    };
    expect([stop('budget'), stop('week'), stop('owner')]).toEqual(['bound', 'bound', undefined]);
  });

  test('its wake-ups count for itself, not among those of all sessions', () => {
    const wake = (id: string, hostedId: string, sessionId: string) =>
      createWake(
        db,
        { id, action: 'wake', hostedId, sessionId, at: T0, note: 'x', chain: 1, payload: null },
        T0,
      );
    const other = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
    const all = setSince(db, T0, { hostedId: hosted, sessionId: sid }).all;
    wake('w-00000002', hosted, sid);
    wake('w-00000003', other.id, 'normal');
    expect(setSince(db, T0, { hostedId: hosted, sessionId: sid })).toMatchObject({
      mine: 1,
      all: all + 1,
    });
  });
});

describe('what happened', () => {
  test('a turn’s end keeps what runs and the start of the last reply, no secret', () => {
    turnEnd(db, memory.id, { background: 2, said: `Done. ghp_${'a1B2'.repeat(9)}` }, T0);
    const [e] = eventsOf(db, memory.id, ['turn-end']);
    expect(JSON.parse(e?.data ?? '{}')).toMatchObject({ background: 2 });
    expect(e?.data).toContain('Done.');
    expect(e?.data).not.toContain('a1B2a1B2');
  });

  test('the same failure counts once a turn, and not once it went through', () => {
    const turn = (at: number) => turnEnd(db, memory.id, { background: 0, said: null }, at);
    noteFailure(db, memory.id, 'bun test cart', T0);
    noteFailure(db, memory.id, 'bun  test cart', T0 + 1);
    turn(T0 + 2);
    expect(failedTurns(db, memory.id, T0)).toBe(1);
    noteFailure(db, memory.id, 'bun test cart', T0 + 3);
    turn(T0 + 4);
    noteFailure(db, memory.id, 'bun test cart', T0 + 5);
    expect(failedTurns(db, memory.id, T0)).toBe(3);
    expect(failedTurns(db, memory.id, T0 + 3)).toBe(2);
    noteFixed(db, memory.id, 'bun test cart', T0 + 6);
    expect(failedTurns(db, memory.id, T0)).toBe(0);
    // One that never failed leaves no trace.
    noteFixed(db, memory.id, 'ls', T0 + 7);
    expect(eventsOf(db, memory.id, ['fixed'])).toHaveLength(1);
  });

  test('old events go as new ones come', () => {
    addEvent(db, memory.id, 'nudge', { at: T0 - EVENTS_KEPT_MS - 1 });
    addEvent(db, memory.id, 'nudge', { at: T0 });
    expect(eventsOf(db, memory.id, ['nudge'])).toHaveLength(1);
  });
});

describe('its nudges', () => {
  const nudge = (after: string, at: number, base: number) => {
    const entry = createNudge(
      db,
      { memoryId: memory.id, hostedId: hosted, sessionId: sid, after, note: 'n1' },
      at,
    );
    if (!entry) return null;
    return deliver(
      db,
      entry,
      { outcome: 'fired', hostedId: hosted, sessionId: sid, startedAt: at, spendBase: base },
      ['active'],
      at,
    );
  };

  test('one turn’s end gets one, whoever asks again', () => {
    expect(nudge('e1', T0, 1)).not.toBeNull();
    expect(nudge('e1', T0 + 1, 1)).toBeNull();
    expect(nudge('e2', T0 + 2, 2)).not.toBeNull();
  });

  test('are no scheduled work of the day, and their spend is its own', () => {
    const before = [openRuns(db).length, runsSince(db, T0).length];
    nudge('e1', T0, 1);
    expect([openRuns(db).length, runsSince(db, T0).length]).toEqual(before);
    expect(openNudge(db, [hosted])?.spendBase).toBe(1);
    expect(ownSpend(db, [hosted], T0, 3.5)).toBe(2.5);
    // The next one ends the first where it begins.
    nudge('e2', T0 + 10, 4);
    expect(ownSpend(db, [hosted], T0, 6)).toBe(5);
    // A wake-up it set itself counts as well.
    createWake(db, {
      id: 'w-00000001',
      action: 'wake',
      hostedId: hosted,
      sessionId: sid,
      at: T0,
      note: 'Look again',
      chain: 1,
      payload: null,
    });
    addRun(db, {
      scheduleId: 'w-00000001',
      dueAt: T0,
      outcome: 'fired',
      hostedId: hosted,
      startedAt: T0 + 20,
      endedAt: T0 + 30,
      spendBase: 10,
      spendEnd: 11,
    });
    expect(ownSpend(db, [hosted], T0, 6)).toBe(6);
    expect(ownSpend(db, [], T0, 6)).toBe(0);
  });
});
