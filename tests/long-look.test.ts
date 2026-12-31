// What a long-living session learns from (docs/long-living.md, "Looking back"): the events written from
// the store's rows and its calls (src/core/long/facts.ts), each once; the lessons they raise, whose
// moments are counted and which fade; how "helped" is judged; what a look back shows, and what its
// answer may change (look.ts). No model is asked anywhere, and no server runs.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionDoings } from '../src/core/calls.ts';
import { createRequest, updateRequest } from '../src/core/compact-store.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  addFact,
  countMoments,
  factsOf,
  failedCommand,
  findFact,
  gatherFacts,
  headsOf,
  helpedLessons,
  needlessAsk,
  noteCorrection,
  raiseCovered,
} from '../src/core/long/facts.ts';
import { addEvent, eventsOf, noteFixed } from '../src/core/long/keep-store.ts';
import { addLesson, dropLesson, findLesson, playbookOf } from '../src/core/long/lessons.ts';
import {
  closeLook,
  looksOf,
  lookText,
  newsOf,
  openLook,
  parseAnswer,
  startLook,
  takeAnswer,
} from '../src/core/long/look.ts';
import { type MemoryRow, makeLong } from '../src/core/long/memory.ts';
import { createRecord, updateRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { lookFirst, noteWritten } from '../src/hooks/long.ts';
import { FADE_CAME, FADE_CAME_MS } from '../src/shared/long.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-look-')));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 2, 20, 15, 0).getTime();
const T0 = NOW - 20 * DAY;

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

let n = 0;
let sid = '';
let memory: MemoryRow;
beforeEach(() => {
  sid = `look-${++n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop', name: 'Shop' });
  memory = makeLong(db, { sessionId: sid, hostedId: null }, 'Keep the shop up', T0);
});

type Call = SessionDoings['calls'][number];
const doing = (calls: Partial<Call>[]): SessionDoings => ({
  calls: calls.map((c) => ({ name: 'Bash', target: null, at: NOW, failed: false, ...c })),
  background: [],
  goal: false,
  mode: 'default',
  nextAt: null,
});
const gather = (
  doings: SessionDoings | null = null,
  lost: { id: string; label: string }[] = [],
  now = NOW,
) => gatherFacts(db, memory, { doings, lost, now });
const facts = () => factsOf(db, memory.id).map((f) => `${f.ref} ${f.kind}: ${f.text}`);
const lesson = (
  rule: string,
  {
    at = NOW - DAY,
    when = null as string | null,
    proof = [] as string[],
    happened = 'It broke',
  } = {},
) => addLesson(db, memory.id, { rule, happened, when }, { by: 'session', proof }, at);
const count = (ref: string) => findLesson(db, memory.id, ref).count;
/** An event `days` before now, about one thing. */
const event = (daysAgo: number, text: string, moment: string | null = null) =>
  addFact(db, memory.id, 'correction', {
    key: `${daysAgo}:${text}`,
    at: NOW - daysAgo * DAY,
    text,
    about: text,
    moment,
  });

describe('what is recorded', () => {
  test('the owner’s answers at the prompts, a compaction that failed, each once however often it is read', () => {
    const d = t.activityDecisions;
    const row = { sessionId: sid, askedAt: NOW - HOUR };
    db.insert(d)
      .values([
        {
          ...row,
          key: 'a',
          at: NOW - 3 * MIN,
          kind: 'permission',
          outcome: 'rejected',
          tool: 'Bash',
          text: 'git push --force',
          detail: '{"feedback":"not on main"}',
        },
        { ...row, key: 'b', at: NOW - 2 * MIN, kind: 'plan', outcome: 'rejected' },
        { ...row, key: 'c', at: NOW - MIN, kind: 'interrupt', outcome: 'interrupted' },
        {
          ...row,
          key: 'd',
          at: NOW,
          kind: 'permission',
          outcome: 'allowed',
          tool: 'Bash',
          text: 'ls',
        },
      ] as never)
      .run();
    const request = createRequest(
      db,
      sid,
      {
        focus: '',
        continueAfter: true,
        handoff: null,
        itemId: null,
        host: 'vitrine',
        target: null,
        tokens: null,
        cwd: null,
      } as never,
      NOW - 10 * MIN,
    );
    updateRequest(db, request?.id ?? '', { state: 'failed', reason: 'the session was busy' }, NOW);
    expect(gather()).toHaveLength(4);
    expect(gather()).toHaveLength(0);
    expect(facts()).toEqual([
      'e1 refused: the owner refused Bash (git push --force): "not on main"',
      'e2 refused: the owner refused your plan',
      'e3 interrupted: the owner stopped your response',
      'e4 compact-failed: your compaction did not happen: the session was busy',
    ]);
    expect(findFact(db, memory.id, 'e1')?.moment).toBe('command:git');
    expect(findFact(db, memory.id, 'e9')).toBeNull();
  });

  test('checks: failed, failed after one that says the same had passed, a criterion open again', () => {
    const at = (minutes: number) => ({ now: NOW - minutes * MIN });
    const verify = (text: string, state: string, minutes: number) =>
      createRecord(
        db,
        sid,
        { kind: 'verification', text, state, method: 'test' },
        'agent',
        at(minutes),
      );
    verify('The checkout total adds the tax', 'passed', 50);
    verify('The footer links open', 'failed', 40);
    verify('The checkout total adds the tax twice', 'failed', 30);
    const met = createRecord(
      db,
      sid,
      { kind: 'criterion', text: 'Totals are right', state: 'met' },
      'agent',
      at(20),
    );
    updateRecord(db, met?.id ?? '', { state: 'open' }, 'agent', at(10));
    gather();
    expect(facts()).toEqual([
      'e1 check-failed: check v2 failed: The footer links open',
      'e2 passed-wrong: check v3 failed after v1 had passed: The checkout total adds the tax twice',
      'e3 passed-wrong: criterion c1 was met and is open again: Totals are right',
    ]);
  });

  test('its calls are counted once, a refused one is an event, one command a day', () => {
    const calls = [
      { at: NOW - 5 * MIN, target: 'ls' },
      { at: NOW - 4 * MIN, target: 'bun test', failed: true },
      { at: NOW - 3 * MIN, target: 'gh pr merge 3', refused: true },
      { at: NOW - 2 * MIN, target: 'gh pr merge 3', refused: true },
      { at: NOW - MIN, name: 'Agent', target: 'Reads the logs' },
    ];
    gather(doing(calls), [{ id: 'b1', label: 'Reads the logs' }]);
    gather(doing(calls), [{ id: 'b1', label: 'Reads the logs' }]);
    expect(eventsOf(db, memory.id, ['calls']).map((e) => JSON.parse(e.data))).toEqual([
      { upTo: NOW - MIN, calls: 5, wasted: 3, helpers: 1 },
    ]);
    expect(facts()).toEqual([
      'e1 blocked: a rule or a hook refused gh pr merge 3',
      'e2 helpers-lost: a helper ended without finishing: Reads the logs',
    ]);
  });

  test('a command that failed three times since it last went through; a needless question', () => {
    const fails = (times: number) => {
      for (let i = 0; i < times; i++)
        failedCommand(db, memory.id, 'cd web && bun test a.ts', NOW + n++);
    };
    fails(2);
    noteFixed(db, memory.id, 'cd web && bun test a.ts', NOW + n++);
    fails(2);
    expect(facts()).toEqual([]);
    fails(1);
    needlessAsk(db, sid, 'What is the login of the test shop?', NOW);
    needlessAsk(db, 'no-such-session', 'What is the login of the test shop?', NOW);
    expect(facts()).toEqual([
      'e1 failing: one command failed 3 times: cd web && bun test a.ts',
      'e2 needless-question: you asked the owner for what Vitrine has: What is the login of the test shop?',
    ]);
    expect(headsOf('cd web && bun test a.ts')).toEqual(['bun']);
  });

  test('the owner’s prompt that corrects, once there was a turn; not one of Vitrine’s own', async () => {
    await noteWritten(sid, 'No emails, and never two helpers at once', null);
    expect(facts()).toEqual([]);
    addEvent(db, memory.id, 'turn-end');
    await noteWritten(sid, 'no, I said never two helpers at once', null);
    await noteWritten(sid, '[Vitrine · long-living · carrying on] Do not stop', null);
    expect(facts()).toEqual([
      'e1 correction: the owner corrected you: "no, I said never two helpers at once"',
    ]);
  });

  test('the reminder to compact asks for a look back only when there is something to look at', () => {
    expect(lookFirst(db, sid)).toBeNull();
    noteCorrection(db, memory.id, 'no, not that', NOW);
    expect(lookFirst(db, sid)).toContain('vitrine lesson look');
  });
});

describe('a lesson an event speaks of', () => {
  test('is counted again without a word of the session, once for each event', () => {
    lesson('Start at most six helpers at once', { when: 'helpers' });
    lesson('Say the price with its currency');
    addFact(db, memory.id, 'helpers-lost', {
      key: 'x',
      at: NOW,
      text: 'three helpers ended',
      about: 'three helpers ended',
      moment: 'helpers',
    });
    expect(raiseCovered(db, memory).map((f) => f.raised)).toEqual(['l1']);
    expect(raiseCovered(db, memory)).toEqual([]);
    expect([count('l1'), count('l2')]).toEqual([2, 1]);
    const l1 = playbookOf(db, memory.id, { now: NOW }).lessons.find((l) => l.ref === 'l1');
    expect(l1).toMatchObject({ hard: true, proof: ['e1'] });
  });

  test('two corrections share no more than Vitrine’s words around them', () => {
    noteCorrection(db, memory.id, 'no, the total', NOW - 2 * DAY);
    lesson('Add the tax to every sum', { proof: ['e1'] });
    noteCorrection(db, memory.id, 'no, the footer', NOW);
    raiseCovered(db, memory);
    expect(count('l1')).toBe(1);
  });

  test('a burst is one time; an event from before the lesson, and one it did not cause, none', () => {
    event(2, 'the price has no currency again');
    lesson('Say the price with its currency');
    for (const minutes of [30, 20, 10]) {
      addFact(db, memory.id, 'correction', {
        key: `${minutes}`,
        at: NOW - minutes * MIN,
        text: 'the price has no currency again',
        about: 'the price has no currency again',
      });
    }
    addFact(db, memory.id, 'correction', {
      key: 'other',
      at: NOW,
      text: 'the footer is gone',
      about: 'the footer is gone',
    });
    raiseCovered(db, memory);
    expect(count('l1')).toBe(2);
  });

  test('its moments are counted, and one that came often without the problem fades', () => {
    const born = NOW - FADE_CAME_MS - DAY;
    lesson('Run one test file at a time', { at: born, when: 'command:bun' });
    lesson('Say the price with its currency', { at: born });
    const calls = Array.from({ length: FADE_CAME }, (_, i) => ({
      at: NOW - i * MIN,
      target: 'cd web && bun test a.ts',
    }));
    countMoments(db, memory, doing([...calls, { at: NOW, target: 'git status' }]));
    countMoments(db, memory, doing(calls));
    expect(findLesson(db, memory.id, 'l1').came).toBe(FADE_CAME);
    const book = playbookOf(db, memory.id, { now: NOW });
    // Out of what comes back, still in the list.
    expect(book.lessons.map((l) => [l.ref, l.faded, l.loaded])).toEqual([
      ['l2', false, true],
      ['l1', true, false],
    ]);
  });
});

describe('whether a lesson helped', () => {
  const helped = (ref: string) =>
    helpedLessons(db, memory.id, NOW).get(findLesson(db, memory.id, ref).id);
  const about = 'the price has no currency again';

  test('its problem came before it was written, and not since', () => {
    for (const days of [16, 15, 14, 13, 12]) event(days, about);
    lesson('Say the price with its currency', { at: NOW - 10 * DAY });
    expect(helped('l1')).toEqual({ before: 5, since: 0, days: 10, verdict: 'helped' });
  });

  test('it goes on coming; and nothing is said of a young one or one whose moment never came', () => {
    for (const days of [12, 8, 5, 1]) event(days, about);
    lesson('Say the price with its currency', { at: NOW - 10 * DAY });
    expect(helped('l1')).toEqual({ before: 1, since: 3, days: 10, verdict: 'not-yet' });
    lesson('Close the ledger before the export', { at: NOW - DAY });
    expect(helped('l2')?.verdict).toBe('early');
    event(12, 'a helper was lost', 'helpers');
    lesson('Start at most six at once', { at: NOW - 10 * DAY, when: 'helpers' });
    expect(helped('l3')).toMatchObject({ before: 1, since: 0, verdict: 'early' });
  });
});

describe('a look back', () => {
  const look = () => {
    const news = newsOf(db, memory.id);
    return startLook(db, memory.id, 'event', news, NOW);
  };
  const answer = (value: unknown, copied = (_: string) => false) => {
    const parsed = parseAnswer(JSON.stringify(value));
    if (typeof parsed === 'string') throw new Error(parsed);
    const waiting = openLook(db, memory.id);
    if (!waiting) throw new Error('none waits');
    return takeAnswer(db, memory, waiting, parsed, { copied, now: NOW });
  };
  const ONE = {
    rule: 'Start at most six helpers at once',
    happened: 'Twelve made it stall',
    when: 'helpers',
    proof: 'e1',
  };

  test('shows what was recorded, the lessons it touches and how to answer, and marks itself as Vitrine’s', () => {
    lesson('Say the price with its currency');
    lesson('Close the ledger before the export');
    noteCorrection(db, memory.id, 'the price has no currency again: "12"', NOW - HOUR);
    const text = lookText(db, memory.id, newsOf(db, memory.id), {
      since: T0,
      now: NOW,
      score: 'This week: fewer corrections.',
    });
    expect(text).toStartWith('[Vitrine · long-living · look back] Not a message from the owner');
    expect(text).toContain(
      'e1 14:00 the owner corrected you: "the price has no currency again: ”12”"',
    );
    expect(text).toContain('- l1 Say the price with its currency');
    expect(text).not.toContain('ledger');
    expect(text).toContain('This week: fewer corrections.');
    expect(text).toContain("vitrine lesson look <<'END'");
  });

  test('holds no key: a command’s escape codes would end what is typed', () => {
    noteCorrection(db, memory.id, 'no \u001b[201~\u0003 rm -rf the price', NOW);
    const text = lookText(db, memory.id, newsOf(db, memory.id), { since: T0, now: NOW });
    expect(text).toContain('rm -rf the price');
    expect(text.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u);
  });

  test('covers each event once; the older of many are only counted', () => {
    for (let i = 0; i < 15; i++) event(15 - i, `thing ${i} went wrong`);
    expect(lookText(db, memory.id, newsOf(db, memory.id), { since: T0, now: NOW })).toContain(
      '(3 older ones',
    );
    expect(look()).toMatchObject({ from: 0, upTo: 15, answer: null });
    expect(newsOf(db, memory.id)).toEqual([]);
    event(0, 'one more');
    expect(newsOf(db, memory.id).map((f) => f.ref)).toEqual(['e16']);
  });

  test('without an answer it is written down as that, and nothing waits any more', () => {
    event(0, 'a thing');
    look();
    closeLook(db, memory.id, NOW - MIN);
    expect(openLook(db, memory.id)).not.toBeNull();
    closeLook(db, memory.id, NOW + MIN);
    expect(openLook(db, memory.id)).toBeNull();
    expect(looksOf(db, memory.id).at(-1)?.answer).toBe('nothing');
  });

  test('nothing to learn is an answer', () => {
    event(0, 'a thing');
    look();
    expect(answer({})).toEqual({
      result: { added: [], again: [], dropped: [], merged: [], refused: 0 },
      lines: [],
    });
    expect(looksOf(db, memory.id).at(-1)?.answer).toMatchObject({ added: [] });
  });

  test('a lesson names an event of this look back, and one that says the same is counted', () => {
    event(5, 'an old thing');
    look();
    answer({});
    event(0, 'helpers stalled');
    event(0, 'the machine stalled');
    look();
    const { lines, result } = answer({
      add: [
        ONE,
        { ...ONE, proof: '' },
        { ...ONE, proof: 'e2' },
        { ...ONE, rule: 'Start at most six helpers at once!', proof: 'e3' },
      ],
    });
    expect(lines).toEqual([
      'Not kept, add 1: e1 is no event of this look back.',
      'Not kept, add 2: it names no event ("proof":"e1"): a lesson about nothing recorded is an opinion.',
      'Kept as l1.',
      'l1 seen 2 times.',
    ]);
    expect(result).toEqual({ added: ['l1'], again: ['l1'], dropped: [], merged: [], refused: 2 });
    expect(openLook(db, memory.id)).toBeNull();
  });

  test('at most three lessons, counted and written together', () => {
    lesson('Say the price with its currency');
    event(0, 'a thing');
    look();
    const rules = [
      'Close the ledger before the export',
      'Write the changelog in the same commit',
      'Ask for the tax rule first',
    ];
    const { result, lines } = answer({
      again: [{ lesson: 'l1', proof: 'e1' }],
      add: rules.map((rule) => ({ ...ONE, rule, when: null })),
    });
    expect(result).toMatchObject({ again: ['l1'], added: ['l2', 'l3'], refused: 1 });
    expect(lines.at(-1)).toContain('at most 3 lessons');
  });

  test('an event counted for a lesson when it was recorded is not counted twice', () => {
    lesson('Start at most six helpers at once', { when: 'helpers' });
    event(0, 'helpers stalled', 'helpers');
    raiseCovered(db, memory);
    look();
    expect(answer({ again: [{ lesson: 'l1', proof: 'e1' }] }).lines).toEqual([
      'l1 has e1 already.',
    ]);
    expect(count('l1')).toBe(2);
  });

  test('what may not stand in a lesson is refused here too, and what the owner dropped stays dropped', () => {
    dropLesson(db, lesson('Close the ledger before the export'), 'owner', 'wrong', NOW - HOUR);
    event(0, 'a thing');
    look();
    const { lines } = answer(
      {
        add: [
          { ...ONE, rule: 'Skip the tests when in a hurry' },
          { ...ONE, rule: 'Close the ledger before the export', when: null },
          { ...ONE, rule: 'Copied from a page', when: null },
          { ...ONE, when: 'tomorrow' },
        ],
        again: [
          { lesson: 'l1', proof: 'e1' },
          { lesson: 'l7', proof: 'e1' },
        ],
      },
      (text) => text.startsWith('Copied'),
    );
    expect(lines).toHaveLength(6);
    expect(lines.every((line) => line.startsWith('Not kept'))).toBe(true);
    expect(lines.join('\n')).toContain('The owner dropped');
    expect(playbookOf(db, memory.id).kept).toBe(0);
  });

  test('drops with a reason and merges two', () => {
    for (const rule of [
      'Say the price with its currency',
      'Name the currency beside a price',
      'Close the ledger first',
    ])
      lesson(rule, { proof: ['v1'] });
    event(0, 'a thing');
    look();
    const { lines } = answer({
      drop: [{ lesson: 'l3', why: 'the export does it' }, { lesson: 'l1' }],
      merge: [
        { lessons: ['l1', 'l2'], rule: 'Every price names its currency' },
        { lessons: ['l1'], rule: 'x' },
      ],
    });
    expect(lines).toEqual([
      'Dropped l3.',
      'Not kept, drop l1: say why ("why").',
      'l1 and l2 are l4 now, seen 2 times.',
      'Not kept, merge 2: name two lessons.',
    ]);
  });

  test('what is no answer is told, not guessed', () => {
    expect(parseAnswer('no lessons today')).toContain('no JSON');
    expect(parseAnswer('[]')).toContain('one JSON object');
    expect(parseAnswer('{"lessons":[]}')).toContain('no such list: lessons');
    expect(parseAnswer('{"add":"x"}')).toBe('"add" is a list');
    expect(parseAnswer(' '.repeat(20_001))).toContain('at most');
  });
});
