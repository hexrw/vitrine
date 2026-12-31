// The score of a long-living session (docs/long-living.md, "The score"): each of its eight numbers from
// seeded rows (src/core/long/score.ts), two weeks held against each other, days that outlive what they
// were counted from, nothing to divide by, and the words (src/shared/long-score.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dayOf } from '../src/core/calendar.ts';
import { type Db, open } from '../src/core/db.ts';
import { addFact } from '../src/core/long/facts.ts';
import { addEvent, type FactKind, noteEvent, turnEnd } from '../src/core/long/keep-store.ts';
import { addLesson, againLesson } from '../src/core/long/lessons.ts';
import { type MemoryRow, makeLong } from '../src/core/long/memory.ts';
import { addItem, closeItem, findItem } from '../src/core/long/queue.ts';
import { countDay, keepDays, scoreOf } from '../src/core/long/score.ts';
import { createRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { directionOf, numberText, scoreLine, TOO_LITTLE } from '../src/shared/long-score.ts';
import type { LongNumber, LongScore } from '../src/shared/types.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-score-')));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 5, 20, 15, 0).getTime();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

let n = 0;
let sid = '';
let memory: MemoryRow;
beforeEach(() => {
  sid = `score-${++n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop', name: 'Shop' });
  memory = makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up', NOW - 30 * DAY);
});

const ago = (days: number) => NOW - days * DAY;
/** Hours it worked on a day, and what that cost: a million fresh input tokens a dollar's worth. */
const worked = (days: number, hours: number, input = 0, sessionId = sid, agentId = '') =>
  db
    .insert(t.usageHistory)
    .values({
      sessionId,
      agentId,
      day: dayOf(ago(days)),
      model: 'claude-opus-4-8',
      workMs: hours * HOUR,
      input,
    })
    .run();
let key = 0;
const happens = (kind: FactKind | 'merged', days: number, times = 1, data = {}) => {
  for (let i = 0; i < times; i++)
    addFact(db, memory.id, kind, { key: `${key++}`, at: ago(days), text: kind, about: '', data });
};
const of = (score: LongScore, name: LongNumber) => {
  const found = score.numbers.find((x) => x.key === name);
  if (!found) throw new Error(name);
  return found;
};
const week = (name: LongNumber) => {
  const { now, before, direction } = of(scoreOf(db, memory, NOW), name);
  return [now, before, direction];
};

describe('each number', () => {
  // Ten hours of work in each of the two weeks.
  beforeEach(() => {
    worked(2, 10);
    worked(9, 10);
  });

  test('corrections, refusals, interrupts and “Not right”, per ten hours', () => {
    worked(3, 10);
    for (const kind of ['correction', 'refused', 'interrupted', 'not-right'] as const)
      happens(kind, 2);
    happens('correction', 9, 4);
    expect(week('corrections')).toEqual([2, 4, 'better']);
  });

  test('what had passed and was wrong, “Not right” after a pass with it', () => {
    happens('passed-wrong', 2, 2);
    happens('not-right', 2, 1, { passed: true });
    happens('not-right', 2, 1, { passed: false });
    happens('passed-wrong', 9, 1);
    expect(week('passed-wrong')).toEqual([3, 1, 'worse']);
  });

  test('idle with a step left, as a share of the time it could have worked', () => {
    addEvent(db, memory.id, 'idle', { at: ago(2), data: { ms: 10 * HOUR } });
    expect(week('idle')).toEqual([0.5, 0, 'worse']);
  });

  test('a mistake made again: lessons seen again, and a command that kept failing, once together', () => {
    const input = { rule: 'One file at a time', happened: 'It stalled', when: null };
    const row = addLesson(db, memory.id, input, { by: 'session' }, ago(12));
    againLesson(db, row, ['e1'], ago(2));
    happens('failing', 2, 1);
    const raised = addFact(db, memory.id, 'failing', {
      key: 'raised',
      at: ago(2),
      text: 'x',
      about: '',
    });
    if (raised) noteEvent(db, raised, { raised: 'l1' });
    expect(week('again')).toEqual([2, 0, 'worse']);
  });

  test('cost by the pull requests seen merged; without any by the steps closed with a proof', () => {
    worked(4, 1, 2_000_000);
    worked(10, 1, 2_000_000);
    const usd = countDay(db, memory, dayOf(ago(4)), NOW).usd;
    expect(usd).toBeGreaterThan(0);
    for (const [text, days, proof] of [
      ['One', 4, 'v1'],
      ['Two', 4, 'v2'],
      ['Three', 10, 'v3'],
      ['Four', 4, null],
    ] as const) {
      const item = addItem(db, memory, { text }, 'session', ago(12));
      closeItem(
        db,
        findItem(db, memory, item.id),
        { state: 'done', proof, why: null } as never,
        ago(days),
      );
    }
    expect(scoreOf(db, memory, NOW).finished).toBe('steps');
    expect(week('cost')).toEqual([usd / 2, usd, 'better']);
    happens('merged', 4);
    expect(scoreOf(db, memory, NOW).finished).toBe('merged');
    expect(week('cost')).toEqual([usd, null, null]);
  });

  test('calls wasted and helpers lost, as shares; needless questions', () => {
    addEvent(db, memory.id, 'calls', { at: ago(2), data: { calls: 90, wasted: 9, helpers: 4 } });
    addEvent(db, memory.id, 'calls', { at: ago(9), data: { calls: 50, wasted: 5, helpers: 1 } });
    happens('helpers-lost', 2, 1, { count: 1 });
    // Started the day before it was counted: never more than all.
    happens('helpers-lost', 9, 1, { count: 3 });
    happens('needless-question', 2);
    expect(week('wasted')).toEqual([0.1, 0.1, 'same']);
    expect(week('helpers')).toEqual([0.25, 1, 'better']);
    expect(week('questions')).toEqual([1, 0, 'worse']);
  });
});

describe('the two weeks', () => {
  test('nothing recorded divides by nothing and says so', () => {
    const score = scoreOf(db, memory, NOW);
    expect(score.enough).toBe(false);
    expect(score.numbers.map((x) => [x.now, x.before, x.direction])).toEqual(
      Array.from({ length: 8 }, () => [null, null, null]),
    );
    expect(score.numbers.every((x) => x.days.every((day) => day === null))).toBe(true);
    expect(scoreLine(score)).toBe(TOO_LITTLE);
  });

  test('under five hours of work in one of them is too little to tell', () => {
    worked(2, 10);
    worked(9, 4.9);
    happens('correction', 9, 5);
    expect(week('corrections')).toEqual([0, expect.any(Number), null]);
    worked(8, 1);
    expect(week('corrections')[2]).toBe('better');
  });

  test('a day without work is a gap; the days start with the memory', () => {
    worked(1, 2);
    happens('correction', 1, 3);
    const score = scoreOf(db, memory, NOW);
    expect(score.days).toHaveLength(14);
    expect(score.days.at(-1)).toEqual({ day: '2026-06-20', workMs: 0 });
    expect(of(score, 'corrections').days.slice(-3)).toEqual([null, 3, null]);
    const young = makeLong(db, { sessionId: null, hostedId: 'h-young' }, 'New', ago(2));
    expect(scoreOf(db, young, NOW).days).toHaveLength(3);
  });

  test('a conversation before a /clear, and helpers’ own work', () => {
    turnEnd(db, memory.id, { background: 0, said: null, session: `${sid}-old` }, ago(2));
    worked(2, 3, 0, `${sid}-old`);
    worked(2, 1);
    worked(2, 5, 1_000_000, sid, 'a1');
    const day = countDay(db, memory, dayOf(ago(2)), NOW);
    expect(day.workMs).toBe(4 * HOUR);
    expect(day.usd).toBeGreaterThan(0);
  });

  test('checks stand beside it', () => {
    const check = { kind: 'verification', text: 'Total', state: 'passed', method: 'test' };
    createRecord(db, sid, check, 'agent', { now: ago(1) });
    expect(scoreOf(db, memory, NOW).week).toMatchObject({ checks: 1, nudges: 0, compactions: 0 });
  });
});

describe('days that are kept', () => {
  test('outlive the rows and the transcript they were counted from', () => {
    worked(2, 8);
    happens('correction', 2, 2);
    expect(keepDays(db, memory, NOW)).toBe(true);
    // All settled but yesterday, which the indexer may still add to.
    keepDays(db, memory, NOW);
    db.delete(t.usageHistory).run();
    db.delete(t.longEvents).run();
    const score = scoreOf(db, memory, NOW);
    expect(score.days.at(-3)).toEqual({ day: '2026-06-18', workMs: 8 * HOUR });
    expect(of(score, 'corrections').now).toBe(2.5);
    expect(keepDays(db, memory, NOW)).toBe(false);
  });

  test('a day that just ended is counted again until noon', () => {
    const night = new Date(2026, 5, 20, 1, 0).getTime();
    worked(1, 1);
    keepDays(db, memory, night);
    worked(1, 2, 0, sid, 'later');
    db.update(t.usageHistory)
      .set({ workMs: 6 * HOUR })
      .run();
    keepDays(db, memory, NOW);
    expect(scoreOf(db, memory, NOW).days.at(-2)?.workMs).toBe(6 * HOUR);
    db.delete(t.usageHistory).run();
    keepDays(db, memory, NOW + HOUR);
    expect(scoreOf(db, memory, NOW + HOUR).days.at(-2)?.workMs).toBe(6 * HOUR);
  });
});

describe('in words', () => {
  test('a fifth is a change, less is none', () => {
    expect(directionOf(0.8, 1)).toBe('better');
    expect(directionOf(0.85, 1)).toBe('same');
    expect(directionOf(1.2, 1)).toBe('worse');
    expect(directionOf(0, 0)).toBe('same');
    expect(directionOf(1, 0)).toBe('worse');
    expect(directionOf(null, 1)).toBeNull();
  });

  test('a value with its unit, and the line', () => {
    expect([
      numberText(0.83, 'per-10h'),
      numberText(0.174, 'share'),
      numberText(3.2, 'usd'),
      numberText(41, 'usd'),
      numberText(null, 'usd'),
    ]).toEqual(['0.8', '17 %', '$3.20', '$41', '–']);
    worked(2, 10);
    worked(9, 10);
    happens('correction', 9, 2);
    happens('needless-question', 2);
    expect(scoreLine(scoreOf(db, memory, NOW))).toBe(
      'Better: corrections 0.0 (2.0 before). Worse: needless questions 1.0 (0.0 before). 3 about the same.',
    );
  });
});
