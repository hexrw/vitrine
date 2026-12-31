// The daily digest of a long-living session (docs/long-living.md, "The digest"; src/core/long/digest.ts):
// when one is due, what it says by rules, Undo of a lesson it named, and a lesson seen three times that
// is offered for every session.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  digestDue,
  digestOf,
  digestsOf,
  noteDigest,
  suggestLesson,
} from '../src/core/long/digest.ts';
import { viewOf } from '../src/core/long/export.ts';
import { addFact, factsOf, ownerDrops } from '../src/core/long/facts.ts';
import { addEvent, setWord, turnEnd } from '../src/core/long/keep-store.ts';
import { addLesson, againLesson, findLesson, playbookOf } from '../src/core/long/lessons.ts';
import { getMemory, type MemoryRow, makeLong } from '../src/core/long/memory.ts';
import { addItem, closeItem, findItem } from '../src/core/long/queue.ts';
import { createRecord } from '../src/core/records.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { listSuggestions } from '../src/core/suggestions.ts';
import { INBOX_KINDS } from '../src/shared/inbox-kinds.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-digest-')));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const MIN = 60_000;
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 5, day, hour, minute).getTime();
const FROM = at(19, 8);
const NOW = at(20, 8);

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

let n = 0;
let sid = '';
let memory: MemoryRow;
beforeEach(() => {
  sid = `digest-${++n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop', name: 'Shop' });
  memory = makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up', at(18, 9));
  setSettings(db, { improvements: true });
});

const lesson = (rule: string, when = at(19, 12)) =>
  addLesson(db, memory.id, { rule, happened: 'It broke', when: null }, { by: 'session' }, when);
const digest = (now = NOW) =>
  digestOf(db, getMemory(db, memory.id) as MemoryRow, {
    title: 'Checkout rewrite',
    from: FROM,
    spentUsd: 31.4,
    now,
  });

test('is due once a day at the hour, also when the computer was off then, and never without one', () => {
  expect(digestDue(db, memory, '08:00', at(18, 23))).toBeNull();
  expect(digestDue(db, memory, '08:00', at(19, 7, 59))).toBeNull();
  expect(digestDue(db, memory, '08:00', at(19, 8))).toBe(at(18, 9));
  expect(digestDue(db, memory, '08:00', at(19, 15))).toBe(at(18, 9));
  expect(digestDue(db, memory, '', at(19, 15))).toBeNull();
  noteDigest(db, memory.id, { from: at(18, 9), digest: null, now: at(19, 15) });
  expect(digestDue(db, memory, '08:00', at(20, 7))).toBeNull();
  expect(digestDue(db, memory, '08:00', at(20, 8))).toBe(at(19, 15));
  // One with nothing to say is not shown on its page.
  expect(digestsOf(db, memory.id)).toEqual([]);
});

test('says nothing of a day the session did not work', () => {
  lesson('Say the price with its currency');
  expect(digest()).toBeNull();
});

test('what it did, learned, waits for and spent, from rows', () => {
  turnEnd(db, memory.id, { background: 0, said: null }, at(19, 20));
  for (const text of ['Fix the total', 'Move the footer', 'Ask for the tax rule']) {
    addItem(db, memory, { text }, 'session', at(18, 10));
  }
  closeItem(
    db,
    findItem(db, memory, 'n1'),
    { state: 'done', proof: 'v1', why: null } as never,
    at(19, 21),
  );
  const check = (state: string) =>
    createRecord(db, sid, { kind: 'verification', text: 'Total', state, method: 'test' }, 'agent', {
      now: at(19, 21),
    });
  check('passed');
  check('passed');
  check('failed');
  addFact(db, memory.id, 'merged', { key: 'pr', at: at(19, 22), text: 'x', about: '' });
  addEvent(db, memory.id, 'idle', { at: at(19, 23), data: { ms: 100 * MIN } });
  lesson('An old one', at(18, 12));
  const old = lesson('Close the ledger first', at(18, 12));
  againLesson(db, old, ['e1'], at(19, 13), 'vitrine');
  lesson('Say the price with its currency');
  setWord(db, memory, 'stopped', 'no-progress', at(19, 23));
  const made = digest();
  expect(made?.title).toBe('Checkout rewrite, since 19 Jun 08:00');
  expect(made?.body.split('\n')).toEqual([
    'Done: 1 step, 1 pull request merged, 2 checks passed, 1 failed; 2 steps left.',
    '- n1 Fix the total',
    'Learned: l3 “Say the price with its currency”; l2 seen again (×2).',
    'Stuck: it stopped: nothing came of its last turns.',
    'Spent: $31.40 in turns it started by itself; 1 h 40 min idle with a step left.',
    'This week against last: Too little to tell yet: both weeks need five hours of work.',
  ]);
  expect(made).toMatchObject({ learned: [findLesson(db, memory.id, 'l3').id], suggest: [] });
});

test('a lesson taken back is an event, and the session does not get it again', () => {
  const row = lesson('Say the price with its currency');
  ownerDrops(db, row, 'the page does it', NOW);
  ownerDrops(db, findLesson(db, memory.id, 'l1'), null, NOW);
  expect(factsOf(db, memory.id).map((f) => [f.kind, f.text])).toEqual([
    [
      'lesson-undone',
      'the owner took your lesson l1 back (the page does it): Say the price with its currency',
    ],
  ]);
  expect(playbookOf(db, memory.id).lines).toEqual([]);
  // The owner's own lesson dropped teaches the session nothing.
  const own = addLesson(
    db,
    memory.id,
    { rule: 'Mine', happened: '', when: null },
    { by: 'owner' },
    NOW,
  );
  ownerDrops(db, own, null, NOW);
  expect(factsOf(db, memory.id)).toHaveLength(1);
});

test('one seen three times is offered for every session; filed once, for the owner to decide', () => {
  turnEnd(db, memory.id, { background: 0, said: null }, at(19, 20));
  const row = lesson('Start at most six helpers at once', at(18, 12));
  againLesson(db, row, ['e1'], at(19, 10));
  expect(digest()?.suggest).toEqual([]);
  againLesson(db, findLesson(db, memory.id, 'l1'), ['e2'], at(19, 14));
  const made = digest();
  expect(made?.suggest).toEqual([row.id]);
  expect(made?.body).toContain('Seen 3 times or more: l1.');
  noteDigest(db, memory.id, { from: FROM, digest: made, now: NOW });
  expect(viewOf(db, memory, NOW).digests).toEqual([
    { at: NOW, from: FROM, learned: [], suggest: [row.id] },
  ]);

  setSettings(db, { improvements: false });
  expect(() => suggestLesson(db, memory, row.id, NOW)).toThrow();
  setSettings(db, { improvements: true });
  suggestLesson(db, memory, row.id, NOW);
  expect(listSuggestions(db, { sessionId: sid })).toMatchObject([
    {
      source: 'owner',
      state: 'new',
      target: 'global',
      text: 'Start at most six helpers at once',
      what: 'It broke',
    },
  ]);
  expect(viewOf(db, memory, NOW).lessons[0]).toMatchObject({ suggested: true, count: 3 });
  expect(() => suggestLesson(db, memory, row.id, NOW)).toThrow('already');
  expect(digest()?.suggest).toEqual([]);
  expect(() => suggestLesson(db, memory, 'no-such', NOW)).toThrow('not a kept lesson');
});

describe('its notice', () => {
  test('is a kind of its own, on, and says nothing went wrong', () => {
    expect(INBOX_KINDS.find((k) => k.kind === 'long-digest')).toMatchObject({
      on: true,
      severity: 'info',
      from: 'vitrine',
    });
  });
});
