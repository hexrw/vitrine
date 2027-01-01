// Where a session is, by its moves (src/core/moves.ts): left out of the importers and the lists
// while it is elsewhere or on its way, refused a start with the reason, here again once a later move
// back has arrived; and the start hook's word, written once.
import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { desktopNow } from '../src/core/desktop.ts';
import { createHosted, getHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { indexSession } from '../src/core/indexer.ts';
import { newMove, type Signpost } from '../src/core/move/plan.ts';
import {
  getMove,
  insertMove,
  isLeftOut,
  type MoveAsked,
  type MovePatch,
  movedBefore,
  movedOf,
  noteStarted,
  setMove,
  signpostOf,
  underWay,
  wakeRefusal,
} from '../src/core/moves.ts';
import { createRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { importHistory } from '../src/core/sessions.ts';
import { ensureSession, listSessions } from '../src/core/store.ts';
import { listTodo, putOffTodo } from '../src/core/todo.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-moves-'));
const kept = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
const WORK = join(ROOT, 'work');
const PROJECT = join(ROOT, 'claude', 'projects', WORK.replace(/[^A-Za-z0-9-]/g, '-'));
mkdirSync(PROJECT, { recursive: true });
mkdirSync(WORK, { recursive: true });

const SID = '11111111-1111-4111-8111-111111111111';
const asked: MoveAsked = {
  when: 'now',
  top: WORK,
  cwd: WORK,
  origin: null,
  take: [],
  leaveFolder: false,
  title: 'x',
};
let db: Db;
let n = 0;
let hid = '';

beforeEach(() => {
  rmSync(join(ROOT, 'data'), { recursive: true, force: true });
  db?.sqlite.close();
  db = open();
  db.insert(t.sessions).values({ id: SID, cwd: WORK, status: 'ended', updatedAt: 1 }).run();
  hid = createHosted(db, {
    cwd: WORK,
    title: 'x',
    claudeSessionId: SID,
    state: 'sleeping',
    origin: 'new',
  }).id;
});

afterEach(() => {
  setSystemTime();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
  process.env.VITRINE_HOME = kept.home;
  process.env.CLAUDE_CONFIG_DIR = kept.claude;
  if (kept.home === undefined) delete process.env.VITRINE_HOME;
  if (kept.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
});

/** A move of the session, as far as `patch` says. */
function move(direction: 'out' | 'in', patch: MovePatch = {}): string {
  const id = `m${++n}`;
  const at = 1_700_000_000_000 + n;
  insertMove(
    db,
    newMove({ id, sessionId: SID, computerId: 'c2', movedBefore: movedBefore(db, SID) }, at),
    { direction, computerName: 'Second', asked },
  );
  setMove(db, id, patch);
  return id;
}

const post = (count: number): string =>
  JSON.stringify({
    sessionId: SID,
    computerId: 'c2',
    computerName: 'Second',
    movedAt: Date.UTC(2027, 0, 3, 12),
    count,
    folder: WORK,
    left: null,
  } satisfies Signpost);

const listed = () => ({
  board: listSessions(db).map((s) => s.id),
  hosted: withBoardFacts(db, [toHosted(getHosted(db, hid) as never)]).map((s) => s.id),
});

describe('where a session is', () => {
  test('without a move it is here, whatever else', () => {
    expect([isLeftOut(db, SID), wakeRefusal(db, SID), signpostOf(db, SID)]).toEqual([
      false,
      null,
      null,
    ]);
    expect(listed()).toEqual({ board: [SID], hosted: [hid] });
  });

  test('on its way it is shown and says so, and does not start', () => {
    move('out', { step: 3 });
    expect(wakeRefusal(db, SID)).toBe('Moving to Second');
    expect(listed()).toEqual({ board: [SID], hosted: [hid] });
    const [row] = withBoardFacts(db, [toHosted(getHosted(db, hid) as never)]);
    expect(row?.moving).toMatchObject({ words: 'Moving to Second: packing', canCancel: true });
    expect(underWay(db).has(SID)).toBe(true);
    expect(isLeftOut(db, SID)).toBe(false);
  });

  test('taken back it may start at once; asked for there and unanswered it may not', () => {
    const id = move('out', { step: 5, state: 'undoing' });
    expect(wakeRefusal(db, SID)).toBeNull();
    setMove(db, id, { step: 7, there: null });
    expect(wakeRefusal(db, SID)).toBe('Moving to Second');
    setMove(db, id, { state: 'kept' });
    expect(wakeRefusal(db, SID)).toBeNull();
  });

  test('gone: on no list, read by no importer, refused a start with the way there', () => {
    writeFileSync(
      join(PROJECT, `${SID}.jsonl`),
      `${JSON.stringify({ type: 'user', sessionId: SID, cwd: WORK, timestamp: new Date().toISOString(), message: { role: 'user', content: 'hello' } })}\n`,
    );
    expect(indexSession(db, SID, WORK).bytes).toBeGreaterThan(0);
    db.delete(t.transcripts).run();
    move('out', { state: 'over', step: 9, there: 'arrived', post: post(1) });
    expect(indexSession(db, SID, WORK).bytes).toBe(0);
    expect(db.select().from(t.transcripts).all()).toEqual([]);
    expect(isLeftOut(db, SID)).toBe(true);
    expect(listed()).toEqual({ board: [], hosted: [] });
    db.delete(t.hostedSessions).run();
    db.delete(t.sessions).run();
    expect(importHistory(db)).toBe(0);
    // The day it left, with the year once that is not this one.
    setSystemTime(new Date('2027-06-15T12:00:00Z'));
    expect(wakeRefusal(db, SID)).toBe('Moved to Second on 3 January: open it there');
    setSystemTime(new Date('2028-06-15T12:00:00Z'));
    expect(wakeRefusal(db, SID)).toBe('Moved to Second on 3 January 2027: open it there');
    expect(movedOf(db, SID)).toMatchObject({ computer: { id: 'c2', name: 'Second' }, url: null });
  });

  test('gone: what it left open waits there, not here', () => {
    const record = createRecord(db, SID, { kind: 'question', text: 'Which one?' }, 'agent');
    if (!record) throw new Error('no question was kept');
    const waits = () => [
      listTodo(db, 'open').items.map((i) => i.record.id),
      desktopNow(db, []).count,
    ];
    expect(waits()).toEqual([[record.id], 1]);
    const id = move('out', { step: 5 });
    expect(waits()).toEqual([[record.id], 1]);
    setMove(db, id, { state: 'over', step: 9, there: 'arrived', post: post(1) });
    expect(waits()).toEqual([[], 0]);
  });

  test('gone: one put off is not taken from the count of what waits here', () => {
    const later = createRecord(db, SID, { kind: 'question', text: 'Which one?' }, 'agent');
    ensureSession(db, 'stays-here', {});
    createRecord(db, 'stays-here', { kind: 'question', text: 'And here?' }, 'agent');
    putOffTodo(db, [later?.id ?? ''], Date.now() + 3_600_000);
    expect(desktopNow(db, []).count).toBe(1);
    move('out', { state: 'over', step: 9, there: 'arrived', post: post(1) });
    expect(listTodo(db, 'open').later).toEqual([]);
    expect(desktopNow(db, []).count).toBe(1);
  });

  test('coming back it stays away until it has arrived, and is then here again', () => {
    move('out', { state: 'over', step: 9, there: 'arrived', post: post(1) });
    const back = move('in', { step: 6 });
    expect(getMove(db, back)?.count).toBe(2);
    expect(wakeRefusal(db, SID)).toBe('Arriving from Second');
    expect(listed()).toEqual({ board: [], hosted: [] });
    // Asked to start: it may, and it is shown, since it may ask something first.
    setMove(db, back, { step: 7, there: null });
    expect(wakeRefusal(db, SID)).toBeNull();
    expect(listed()).toEqual({ board: [SID], hosted: [hid] });
    expect(isLeftOut(db, SID)).toBe(true);
    expect(signpostOf(db, SID)).not.toBeNull();
    expect(noteStarted(db, SID, WORK)).toBe('arrived');
    expect([isLeftOut(db, SID), signpostOf(db, SID), wakeRefusal(db, SID)]).toEqual([
      false,
      null,
      null,
    ]);
    // Taken back instead, the signpost holds as before.
    setMove(db, back, { state: 'undone', there: 'refused' });
    expect(signpostOf(db, SID)?.count).toBe(1);
  });
});

describe('the start hook’s word', () => {
  test('is taken once, of a start that was asked for', () => {
    const id = move('in', { step: 7, there: 'not-started' });
    expect(noteStarted(db, SID, WORK)).toBeNull();
    setMove(db, id, { there: null });
    expect(noteStarted(db, 'another', WORK)).toBeNull();
    expect(noteStarted(db, SID, WORK)).toBe('arrived');
    expect(noteStarted(db, SID, WORK)).toBeNull();
    // Cancelled first, the hook comes too late.
    setMove(db, id, { state: 'undoing', there: 'refused' });
    expect(noteStarted(db, SID, WORK)).toBeNull();
  });

  test('in another folder says that it did not arrive', () => {
    const id = move('in', {
      step: 7,
      there: null,
      arrival: JSON.stringify({ folder: join(ROOT, 'elsewhere') }),
    });
    expect(noteStarted(db, SID, WORK)).toBe('refused');
    expect(getMove(db, id)).toMatchObject({ state: 'undoing', there: 'refused' });
    expect(getMove(db, id)?.why).toContain(WORK);
  });
});
