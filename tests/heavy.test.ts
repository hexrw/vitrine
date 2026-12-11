// The heavy-use flag (src/core/heavy.ts) on a controlled history: the minimum of history, the
// floor, each sensitivity, one notification per step and none on a repeat, a subagent flagged in
// an ordinary session, the marks on rows, why a session costs what it does, and the figures of a
// working session read past the indexer (usage-tail.ts).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dayOf } from '../src/core/calendar.ts';
import { type Db, open } from '../src/core/db.ts';
import { Baselines, checkHeavy, reasonText, spendReasons } from '../src/core/heavy.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import { heavyMarks, readSessionSpend } from '../src/core/spend.ts';
import * as store from '../src/core/store.ts';
import { forgetTails, freshSpend } from '../src/core/usage-tail.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-heavy-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const HOUR = 3_600_000;
const NOW = T0 + 30 * 24 * HOUR;
const DAY = dayOf(NOW);
/** Output tokens of Opus 5.5 worth `usd` at list price ($20 per million). */
const worth = (usd: number) => Math.round((usd * 1e6) / 20);

let db: Db;
let n = 0;

beforeAll(() => {
  db = open();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

beforeEach(() => {
  for (const table of [t.usageHistory, t.usageAgents, t.usageFlags, t.notifications]) {
    db.delete(table).run();
  }
  db.delete(t.sessions).run();
  db.delete(t.projects).run();
  db.insert(t.projects)
    .values([
      { id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 },
      { id: 'p-blog', name: 'blog', createdAt: 1, updatedAt: 1 },
    ])
    .run();
});

/** A session that started `hoursAgo` before NOW and spent `usd`; `running`: it works now. */
function session(
  usd: number,
  {
    hoursAgo = 24,
    project = 'p-shop',
    running = false,
    agents = [] as [string, string, number][],
  } = {},
): string {
  const id = `aaaaaaaa-4444-4000-8000-${String(++n).padStart(12, '0')}`;
  const startedAt = NOW - hoursAgo * HOUR;
  db.insert(t.sessions)
    .values({
      id,
      cwd: '/Users/me/Work/shop',
      projectId: project,
      startedAt,
      updatedAt: running ? NOW : startedAt + HOUR,
      status: running ? 'working' : 'ended',
    })
    .run();
  const row = (agentId: string, cost: number) => ({
    sessionId: id,
    agentId,
    day: dayOf(startedAt),
    model: 'claude-opus-5-5',
    rate: '',
    replies: 10,
    output: worth(cost),
    workMs: HOUR,
  });
  db.insert(t.usageHistory).values(row('', usd)).run();
  for (const [agentId, kind, cost] of agents) {
    db.insert(t.usageHistory).values(row(agentId, cost)).run();
    db.insert(t.usageAgents)
      .values({
        sessionId: id,
        agentId,
        kind,
        label: `Look into ${kind}`,
        startedAt: startedAt + 1,
      })
      .run();
  }
  return id;
}

/** Twelve ordinary sessions of the shop, a dollar each. */
const usualWeek = () => {
  for (let i = 0; i < 12; i++) session(1, { hoursAgo: 48 + i });
};

const check = (opts: { sensitivity?: 'off' | 'low' | 'normal' | 'high'; floor?: number } = {}) =>
  checkHeavy(db, new Baselines(db, opts.floor ?? 0), {
    now: NOW,
    sensitivity: opts.sensitivity ?? 'normal',
  });

const notes = () => db.select().from(t.notifications).all();
const grow = (id: string, usd: number) =>
  db
    .update(t.usageHistory)
    .set({ output: worth(usd) })
    .where(eq(t.usageHistory.sessionId, id))
    .run();

describe('when a session is flagged', () => {
  test('nothing below ten earlier sessions to compare with', () => {
    for (let i = 0; i < 9; i++) session(1, { hoursAgo: 48 + i });
    session(50, { running: true });
    expect(check()).toEqual([]);
    expect(db.select().from(t.usageFlags).all()).toEqual([]);
  });

  test('at three times usual (normal), with one notification per step and none on a repeat', () => {
    usualWeek();
    const id = session(3.5, { running: true });
    const first = check();
    expect(first.map((r) => [r.sessionId, r.agentId, r.step])).toEqual([[id, null, 1]]);
    expect(first[0]?.factor).toBeCloseTo(3.5, 6);
    expect(notes()).toMatchObject([
      {
        kind: 'heavy-use',
        title: 'Used 4x what your sessions usually do',
        severity: 'notice',
        sessionId: id,
        aboutType: 'session',
        aboutId: id,
        key: `heavy-use:${id}:${DAY}`,
        count: 1,
      },
    ]);
    expect(notes()[0]?.body).toContain('$3.50 at list price');
    // The same step again: nothing new.
    expect(check()).toEqual([]);
    expect(notes()[0]?.count).toBe(1);
    // The next step folds into the day's notification, now a warning.
    grow(id, 7);
    expect(check().map((r) => r.step)).toEqual([2]);
    expect(notes()).toMatchObject([
      { count: 2, severity: 'warning', title: 'Used 7x what your sessions usually do' },
    ]);
    expect(heavyMarks(db, [id]).get(id)).toEqual({ factor: 7, step: 2, agentId: null });
  });

  test('usual comes from the same project while it has enough history, else from all', () => {
    usualWeek();
    for (let i = 0; i < 10; i++) session(10, { hoursAgo: 48 + i, project: 'p-blog' });
    // Usual for the blog is $10: $25 is not heavy there, $35 is.
    expect(check().length).toBe(0);
    session(25, { running: true, project: 'p-blog' });
    expect(check()).toEqual([]);
    const id = session(35, { running: true, project: 'p-blog' });
    expect(check().map((r) => r.sessionId)).toEqual([id]);
  });

  test('the floor: usual never counts as less than it', () => {
    usualWeek();
    const id = session(4, { running: true });
    expect(check({ floor: 5 })).toEqual([]);
    grow(id, 16);
    expect(check({ floor: 5 }).map((r) => [r.step, r.factor])).toEqual([[1, 3.2]]);
  });

  test('each sensitivity', () => {
    usualWeek();
    session(2.5, { running: true });
    session(4, { running: true });
    session(9, { running: true });
    const steps = (sensitivity: 'off' | 'low' | 'normal' | 'high') => {
      db.delete(t.usageFlags).run();
      return check({ sensitivity })
        .map((r) => r.step)
        .sort();
    };
    expect(steps('off')).toEqual([]);
    expect(steps('low')).toEqual([1]);
    expect(steps('normal')).toEqual([1, 2]);
    expect(steps('high')).toEqual([1, 2, 3]);
  });

  test('a subagent far above others of its kind, in an otherwise ordinary session', () => {
    for (let i = 0; i < 12; i++) {
      session(1, { hoursAgo: 48 + i, agents: [[`e${i}`, 'Explore', 0.25]] });
    }
    const id = session(1, { running: true, agents: [['big', 'Explore', 1.5]] });
    const raised = check();
    expect(raised.map((r) => [r.sessionId, r.agentId, r.step])).toEqual([[id, 'big', 2]]);
    expect(notes()[0]?.title).toBe('A subagent used 6x what one like it usually does');
    expect(notes()[0]?.body).toContain('Its Explore subagent “Look into Explore” has cost $1.50');
    expect(heavyMarks(db, [id]).get(id)).toMatchObject({ step: 2, agentId: 'big' });
    expect(readSessionSpend(db, id).agents[0]?.heavy).toMatchObject({ step: 2, agentId: 'big' });
  });

  test('sessions that stopped a while ago are not looked at', () => {
    usualWeek();
    session(50, { hoursAgo: 3 });
    expect(check()).toEqual([]);
  });
});

describe('why a session costs what it does', () => {
  test('a subagent that took most of it, writes after the cache expired, a long run', () => {
    usualWeek();
    const id = session(1, { running: true, agents: [['big', 'general-purpose', 3]] });
    db.update(t.usageHistory)
      .set({ cacheWrite1h: 250_000, cacheRewrite: 200_000, replies: 500, toolCalls: 450 })
      .where(eq(t.usageHistory.agentId, ''))
      .run();
    const reasons = spendReasons(readSessionSpend(db, id));
    expect(reasons.map((r) => r.kind)).toEqual(['subagent', 'rewrite', 'loop', 'output']);
    expect(reasons[0]).toMatchObject({ agentId: 'big', agentKind: 'general-purpose' });
    expect(reasonText(reasons[1]!)).toMatch(/^\d+% went on writing its context to the cache again/);
    expect(reasonText(reasons[2]!)).toBe(
      'It kept going: 510 replies and 450 tool calls over 2.0 h of work.',
    );
  });
});

describe('a working session, read past the indexer', () => {
  const SID = 'bbbbbbbb-4444-4000-8000-000000000001';
  const CWD = '/Users/me/Work/shop';
  const L = lines({ sessionId: SID, cwd: CWD });
  const reply = (minute: number, id: string, output: number) =>
    L.said(minute, id, 'Working.', {
      usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 0 },
    });
  const path = join(CLAUDE, 'projects', encodeCwd(CWD), `${SID}.jsonl`);

  test('adds the replies written since, and of a reply already counted only what it grew by', () => {
    forgetTails();
    mkdirSync(join(CLAUDE, 'projects', encodeCwd(CWD)), { recursive: true });
    writeFileSync(path, jsonl([L.typed(0, 'Go'), reply(1, 'm1', 100)]));
    store.ensureSession(db, SID, { cwd: CWD });
    indexSession(db, SID, CWD);
    const stored = readSessionSpend(db, SID).total.output;
    expect(stored).toBe(100);
    // m1 streams on to 300 tokens, then m2 comes: the indexer has read neither.
    appendFileSync(path, jsonl([reply(2, 'm1', 300), reply(3, 'm2', 50)]));
    const tail = freshSpend(db, [SID], Date.now());
    expect(tail.map((r) => [r.agentId, r.model, r.replies, r.output])).toEqual([
      ['', 'claude-opus-5-5', 1, 250],
    ]);
    expect(readSessionSpend(db, SID, tail).total.output).toBe(350);
    // Asked again with nothing new: the same figures, nothing read twice.
    expect(freshSpend(db, [SID], Date.now())).toEqual(tail);
    // Once the indexer has read it, the tail is empty.
    indexSession(db, SID, CWD);
    expect(freshSpend(db, [SID], Date.now())).toEqual([]);
    expect(readSessionSpend(db, SID).total.output).toBe(350);
  });
});
