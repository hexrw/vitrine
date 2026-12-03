// Working time: how long Claude was busy for the person in a session, read
// from the transcript's own timeline rather than Claude Code's turn_duration
// lines, which count a dialog left open overnight and can reach back over
// earlier turns.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dayOf, nextDay, startOfDay } from '../src/core/calendar.ts';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { sessionUsage } from '../src/core/usage.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-worktime-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SHOP = '/Users/me/Work/shop';
const SID = 'aaaaaaaa-3333-4000-8000-000000000001';
const SLOW = 'bbbbbbbb-3333-4000-8000-000000000002';
const MIN = 60_000;
/** Minutes from T0 to the second local midnight after it. */
const MID = ((startOfDay(nextDay(dayOf(T0 + 24 * 60 * MIN))) ?? 0) - T0) / MIN;

const question = {
  questions: [
    {
      question: 'Which cart?',
      header: 'Cart',
      multiSelect: false,
      options: [{ label: 'Old' }, { label: 'New' }],
    },
  ],
};

function transcript(sessionId: string) {
  const L = lines({ sessionId, cwd: SHOP });
  return [
    L.typed(0, 'Plan the cart'),
    L.said(1, 'm1', 'Looking.'),
    L.tool(2, 't1', 'Bash', { command: 'ls' }),
    L.result(3, 't1', 'cart.ts'),
    L.tool(4, 'q1', 'AskUserQuestion', question),
    // Answered ten hours later: waiting on the person, not working.
    L.answer(604, 'q1', 'Your questions have been answered: "Which cart?"="New"', {
      toolUseResult: { ...question, answers: { 'Which cart?': 'New' } },
    }),
    L.said(605, 'm2', 'Done with the plan.'),
    // Claude Code counts the whole wait as the turn's duration.
    L.turn(605, 605 * MIN),
    L.typed(700, 'Run the tests'),
    L.tool(701, 'b1', 'Bash', { command: 'bun test' }),
    // Four minutes at a permission prompt.
    L.answer(705, 'b1', '3 pass', {
      permissionDecision: { decision: 'accept', source: 'user_temporary' },
    }),
    L.said(706, 'm3', 'Tests pass.'),
    // This turn ended without a turn_duration line; a background task's
    // notification starts the next one, and its turn_duration reaches back
    // over the previous turn.
    L.notification(760),
    L.said(761, 'm4', 'Noted.'),
    L.turn(761, 61 * MIN),
    // Written by Claude Code itself when the session was resumed much later.
    L.said(1000, 'm5', 'No response requested.', { model: '<synthetic>' }),
    // A command that runs past midnight.
    L.typed(MID - 20, 'Run the long job'),
    L.tool(MID - 19, 'b2', 'Bash', { command: 'make long' }),
    L.result(MID + 11, 'b2', 'done'),
    L.said(MID + 12, 'm6', 'Finished.'),
    L.turn(MID + 12, 32 * MIN),
  ];
}

const A = lines({ sessionId: SID, cwd: SHOP, sidechain: true });
/** A background subagent working while the session itself waits. */
const AGENT = [A.typed(702, 'Check the cart'), A.said(712, 'a1', 'Checked.')];

let db: Db;

function write(sessionId: string) {
  const dir = join(CLAUDE, 'projects', encodeCwd(SHOP));
  mkdirSync(join(dir, sessionId, 'subagents'), { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), jsonl(transcript(sessionId)));
  writeFileSync(join(dir, sessionId, 'subagents', 'agent-x.jsonl'), jsonl(AGENT));
  store.ensureSession(db, sessionId, { cwd: SHOP });
}

beforeAll(() => {
  db = open();
  write(SID);
  write(SLOW);
  indexSession(db, SID, SHOP);
  // One line per step: every tool result arrives in a later pass than its call.
  indexSession(db, SLOW, SHOP, { stepBytes: 1, stepMs: 1000, maxLine: 16 << 20 });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const facts = (id: string) =>
  db.select().from(t.activity).where(eq(t.activity.sessionId, id)).get();

describe('working time', () => {
  test('counts only the stretches Claude was busy, never a wait on the person', () => {
    const row = facts(SID);
    // 5 minutes for the plan, 2 for the tests, 1 for the notification, 32 for the long job.
    expect(row?.workMs).toBe(40 * MIN);
    expect(row?.turns).toBe(3);
    const span = (row?.endedAt ?? 0) - (row?.startedAt ?? 0);
    expect(row?.workMs ?? 0).toBeLessThanOrEqual(span);
  });

  test('is split across the days it falls in', () => {
    const days = sessionUsage(db, SID, 'ready').days.map((d) => [d.day, d.workMs]);
    expect(days).toEqual([
      [dayOf(T0), 8 * MIN],
      [dayOf(T0 + (MID - 1) * MIN), 20 * MIN],
      [dayOf(T0 + MID * MIN), 12 * MIN],
    ]);
  });

  test("agent time adds the subagents' own working time", () => {
    const usage = sessionUsage(db, SID, 'ready');
    expect(usage.workMs).toBe(40 * MIN);
    expect(usage.agentMs).toBe(50 * MIN);
    expect(facts(SID)?.agentMs).toBe(50 * MIN);
  });

  test('comes out the same however the transcript is cut into passes', () => {
    expect(facts(SLOW)?.workMs).toBe(40 * MIN);
    expect(facts(SLOW)?.agentMs).toBe(50 * MIN);
    expect(sessionUsage(db, SLOW, 'ready').days).toEqual(sessionUsage(db, SID, 'ready').days);
  });
});
