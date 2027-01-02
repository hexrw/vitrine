// The usage history (src/core/history.ts, spend.ts): what the indexer stores per session, subagent,
// day, model and rate, how it survives a transcript being cleaned up, and what the Usage page's
// API answers. Transcripts are invented, shaped like Claude Code 2.1.33x's.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { dayOf, nextDay, startOfDay } from '../src/core/calendar.ts';
import { type Db, open } from '../src/core/db.ts';
import { forgetCutoff, pruneHistory } from '../src/core/history.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import {
  addRow,
  dayCosts,
  noSpendTotals,
  readSessionSpend,
  tokensOf,
  usageHistory,
} from '../src/core/spend.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { SessionSpendResponse, UsageHistoryResponse } from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-history-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SHOP = '/Users/me/Work/shop';
const BLOG = '/Users/me/Work/blog';
const CART = 'aaaaaaaa-3333-4000-8000-000000000001';
const LATE = 'bbbbbbbb-3333-4000-8000-000000000002';
const GONE = 'cccccccc-3333-4000-8000-000000000003';
const min = (m: number) => T0 + m * 60_000;
const DAY0 = dayOf(T0);

/** A reply's usage as Claude Code writes it, cache writes split by lifetime. */
const usage = (
  input: number,
  output: number,
  { read = 0, w5m = 0, w1h = 0, searches = 0, speed = 'standard' } = {},
) => ({
  usage: {
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: w5m + w1h,
    cache_creation: { ephemeral_5m_input_tokens: w5m, ephemeral_1h_input_tokens: w1h },
    server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 },
    service_tier: 'standard',
    speed,
    inference_geo: 'global',
  } as never,
});

const L = lines({ sessionId: CART, cwd: SHOP });
const CART_LINES = [
  L.typed(0, 'Fix the cart'),
  L.said(1, 'r1', 'Looking.', usage(10, 100, { w1h: 5000 })),
  L.tool(2, 'toolu_1', 'Agent', { description: 'Find the cart code', subagent_type: 'Explore' }),
  L.result(3, 'toolu_1', 'found it'),
  L.tool(4, 'toolu_2', 'Bash', { command: 'ls' }),
  L.result(5, 'toolu_2', 'a b'),
  L.said(6, 'r2', 'Done.', usage(5, 50, { read: 5000, w1h: 200 })),
  L.turn(7, 60_000),
  // Two hours later: the one-hour cache has expired, so the context is written again.
  L.typed(130, 'Again'),
  L.said(131, 'r3', 'Back.', usage(5, 20, { w1h: 6000 })),
  L.said(132, 'r4', 'Searched.', usage(1, 10, { searches: 2, speed: 'fast' })),
];
const A = lines({ sessionId: CART, cwd: SHOP, sidechain: true });
const EXPLORE_LINES = [
  A.typed(2, 'Find the cart code'),
  A.said(3, 's1', 'Found.', { model: 'claude-haiku-5-5', ...usage(20, 30, { w5m: 1000 }) }),
  // Nine minutes on: its five-minute cache had expired.
  A.said(12, 's2', 'More.', { model: 'claude-haiku-5-5', ...usage(5, 5, { w5m: 1200 }) }),
];
const REVIEW_LINES = [
  A.typed(20, 'Review the cart change'),
  A.said(21, 't1', 'Fine.', { model: 'claude-sonnet-5-5', ...usage(3, 4) }),
];

// A session working across midnight, local time.
const MIDNIGHT = ((startOfDay(nextDay(DAY0)) ?? 0) - T0) / 60_000;
const N = lines({ sessionId: LATE, cwd: BLOG, branch: 'main' });
const LATE_LINES = [
  N.typed(MIDNIGHT - 2, 'One more thing'),
  N.said(MIDNIGHT + 3, 'n1', 'Done.', usage(7, 70)),
];

const G = lines({ sessionId: GONE, cwd: BLOG, branch: 'main' });
const GONE_LINES = [G.typed(0, 'Old work'), G.said(1, 'g1', 'Done.', usage(1, 1000))];

let db: Db;
let app: ReturnType<typeof createApp>;

const folder = (cwd: string) => join(CLAUDE, 'projects', encodeCwd(cwd));
function write(cwd: string, id: string, values: unknown[]) {
  mkdirSync(folder(cwd), { recursive: true });
  writeFileSync(join(folder(cwd), `${id}.jsonl`), jsonl(values));
}
function writeAgent(cwd: string, id: string, agent: string, values: unknown[], meta: object) {
  const dir = join(folder(cwd), id, 'subagents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `agent-${agent}.jsonl`), jsonl(values));
  writeFileSync(join(dir, `agent-${agent}.meta.json`), JSON.stringify(meta));
}

/** Every history row of a session, in a stable order. */
const rowsOf = (id: string) =>
  db
    .select()
    .from(t.usageHistory)
    .where(eq(t.usageHistory.sessionId, id))
    .orderBy(
      asc(t.usageHistory.agentId),
      asc(t.usageHistory.day),
      asc(t.usageHistory.model),
      asc(t.usageHistory.rate),
    )
    .all();
const daily = () =>
  db
    .select()
    .from(t.usageDaily)
    .orderBy(
      asc(t.usageDaily.day),
      asc(t.usageDaily.kind),
      asc(t.usageDaily.model),
      asc(t.usageDaily.rate),
    )
    .all();

beforeAll(() => {
  db = open();
  write(SHOP, CART, CART_LINES);
  writeAgent(SHOP, CART, 'e1', EXPLORE_LINES, {
    agentType: 'Explore',
    description: 'Find the cart code',
    toolUseId: 'toolu_1',
  });
  // A member of an agent team: its agentType is its name, its kind is spawnedAgentType.
  writeAgent(SHOP, CART, 'r1', REVIEW_LINES, {
    agentType: 'cart-reviewer',
    name: 'cart-reviewer',
    spawnedAgentType: 'general-purpose',
    description: 'Review the cart change',
  });
  write(BLOG, LATE, LATE_LINES);
  write(BLOG, GONE, GONE_LINES);
  store.ensureSession(db, CART, { cwd: SHOP, name: 'Cart fix' });
  store.ensureSession(db, LATE, { cwd: BLOG });
  store.ensureSession(db, GONE, { cwd: BLOG });
  for (const [id, cwd] of [
    [CART, SHOP],
    [LATE, BLOG],
    [GONE, BLOG],
  ] as const) {
    indexSession(db, id, cwd);
  }
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const zero = {
  replies: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRewrite: 0,
  webSearch: 0,
  toolCalls: 0,
  workMs: 0,
};

describe('what the indexer stores', () => {
  test('per session, subagent, day, model and rate: tokens by kind, tool calls, working time', () => {
    const rows = rowsOf(CART).map(({ sessionId: _, ...r }) => r);
    expect(rows).toEqual([
      {
        ...zero,
        agentId: '',
        day: DAY0,
        model: 'claude-opus-5-5',
        rate: '',
        // r1, the two tool calls' replies, r2, r3
        replies: 5,
        input: 24,
        output: 190,
        cacheRead: 5000,
        cacheWrite1h: 11_200,
        // r3 came two hours after r2: its writes are the context written again.
        cacheRewrite: 6000,
        toolCalls: 2,
        // Prompt to r1 and on to r2 (six minutes), Again to r3: busy; the two hours between are not.
        workMs: 7 * 60_000,
      },
      {
        ...zero,
        agentId: '',
        day: DAY0,
        model: 'claude-opus-5-5',
        rate: 'fast',
        replies: 1,
        input: 1,
        output: 10,
        webSearch: 2,
        workMs: 60_000,
      },
      {
        ...zero,
        agentId: 'e1',
        day: DAY0,
        model: 'claude-haiku-5-5',
        rate: '',
        replies: 2,
        input: 25,
        output: 35,
        cacheWrite5m: 2200,
        cacheRewrite: 1200,
        workMs: 10 * 60_000,
      },
      {
        ...zero,
        agentId: 'r1',
        day: DAY0,
        model: 'claude-sonnet-5-5',
        rate: '',
        replies: 1,
        input: 3,
        output: 4,
        workMs: 60_000,
      },
    ]);
  });

  test('each subagent: its kind, what it was asked and the call that started it', () => {
    const agents = db
      .select()
      .from(t.usageAgents)
      .where(eq(t.usageAgents.sessionId, CART))
      .orderBy(asc(t.usageAgents.agentId))
      .all();
    expect(agents).toEqual([
      {
        sessionId: CART,
        agentId: 'e1',
        kind: 'Explore',
        label: 'Find the cart code',
        callId: 'toolu_1',
        startedAt: min(2),
      },
      {
        sessionId: CART,
        agentId: 'r1',
        kind: 'general-purpose',
        label: 'Review the cart change',
        callId: null,
        startedAt: min(20),
      },
    ]);
  });

  test('a session working across midnight counts each stretch on its own day', () => {
    const rows = rowsOf(LATE);
    const next = nextDay(DAY0);
    expect(rows.map((r) => [r.day, r.model, r.replies, r.workMs])).toEqual([
      [DAY0, 'claude-opus-5-5', 0, 2 * 60_000],
      [next, 'claude-opus-5-5', 1, 3 * 60_000],
    ]);
  });

  test('the day totals add up the sessions of each day, project, kind, model and rate', () => {
    const project = (id: string) =>
      db.select().from(t.sessions).where(eq(t.sessions.id, id)).get()?.projectId ?? '';
    const day = daily().filter((r) => r.day === DAY0 && r.model === 'claude-opus-5-5');
    const shape = (r: (typeof day)[number]) => [
      r.projectId,
      r.kind,
      r.rate,
      r.sessions,
      r.replies,
      r.output,
    ];
    expect(day.map(shape).sort()).toEqual(
      [
        // CART's own conversation, in fast mode too
        [project(CART), '', '', 1, 5, 190],
        [project(CART), '', 'fast', 1, 1, 10],
        // GONE's, and LATE's two minutes before midnight
        [project(GONE), '', '', 2, 1, 1000],
      ].sort(),
    );
    expect(project(CART)).not.toBe(project(GONE));
    const kinds = daily()
      .filter((r) => r.day === DAY0 && r.kind !== '')
      .map((r) => [r.kind, r.model]);
    expect(kinds).toEqual([
      ['Explore', 'claude-haiku-5-5'],
      ['general-purpose', 'claude-sonnet-5-5'],
    ]);
  });

  test('reading the transcripts again changes nothing', () => {
    const before = { rows: rowsOf(CART), daily: daily() };
    const run = indexSession(db, CART, SHOP);
    expect(run.stored).toBe(false);
    expect({ rows: rowsOf(CART), daily: daily() }).toEqual(before);
  });

  test('a parser bump reads it again, a few bytes a step, to the same history', () => {
    const before = { rows: rowsOf(CART), daily: daily() };
    db.update(t.activity).set({ version: 4 }).where(eq(t.activity.sessionId, CART)).run();
    const run = indexSession(db, CART, SHOP, { stepBytes: 400, stepMs: 1000, maxLine: 1 << 20 });
    expect(run.steps).toBeGreaterThan(5);
    expect({ rows: rowsOf(CART), daily: daily() }).toEqual(before);
  });

  test('a session whose transcript is gone keeps its history through a parser bump', () => {
    const before = rowsOf(GONE);
    expect(before.length).toBe(1);
    rmSync(join(folder(BLOG), `${GONE}.jsonl`));
    db.update(t.activity).set({ version: 4 }).where(eq(t.activity.sessionId, GONE)).run();
    indexSession(db, GONE, BLOG);
    expect(db.select().from(t.activity).where(eq(t.activity.sessionId, GONE)).all()).toEqual([]);
    expect(rowsOf(GONE)).toEqual(before);
  });
});

describe('what the API answers', () => {
  test('a range: totals at list price, days, splits, the most expensive sessions and subagents', async () => {
    const res = await app.request(`/api/usage/history?from=${DAY0}&to=${DAY0}`);
    expect(res.status).toBe(200);
    const u = (await res.json()) as UsageHistoryResponse;
    expect(u.sessions).toBe(3);
    expect(u.total.replies).toBe(10);
    // Opus 5.5: 24 in at $4, 190 out at $20, 5000 read at $0.20, 11200 1h writes at $8;
    // fast: 1 in at $8, 10 out at $40, 2 searches at a cent; Haiku 5.5: 25 in, 35 out, 2200 5m
    // writes at $0.125; Sonnet 5.5: 3 in at $2, 4 out at $10; GONE: 1 in, 1000 out at Opus.
    const opus = (24 * 4 + 190 * 20 + 5000 * 0.2 + 11_200 * 8 + 4 + 1000 * 20) / 1e6;
    const fast = (8 + 400) / 1e6 + 0.02;
    const haiku = (25 * 0.1 + 35 * 0.5 + 2200 * 0.125) / 1e6;
    const sonnet = (3 * 2 + 4 * 10) / 1e6;
    expect(u.total.cost).toBeCloseTo(opus + fast + haiku + sonnet, 9);
    expect(u.total.costs.cacheRewrite).toBeCloseTo((6000 * 8 + 1200 * 0.125) / 1e6, 9);
    expect(u.days.map((d) => d.day)).toEqual([DAY0]);
    expect(u.byKind.map((g) => g.key)).toEqual(['', 'Explore', 'general-purpose']);
    expect(u.byModel[0]).toMatchObject({ key: 'claude-opus-5-5', label: 'Opus 5.5' });
    expect(u.topSessions.map((s) => [s.id, s.agents])).toEqual([
      [CART, 2],
      [GONE, 0],
      [LATE, 0],
    ]);
    expect(u.topSessions[0]?.name).toBe('Cart fix');
    expect(u.topAgents.map((a) => [a.agentId, a.kind, a.label])).toEqual([
      ['e1', 'Explore', 'Find the cart code'],
      ['r1', 'general-purpose', 'Review the cart change'],
    ]);
    expect(u.previous.total.cost).toBe(0);
    expect(u.prices.source).toContain('platform.claude.com');
  });

  test('a session: its own conversation, each subagent, its models and days', async () => {
    const res = await app.request(`/api/sessions/${CART}/spend`);
    expect(res.status).toBe(200);
    const s = (await res.json()) as SessionSpendResponse;
    expect(s.agents.map((a) => [a.agentId, a.kind, a.total.replies])).toEqual([
      ['e1', 'Explore', 2],
      ['r1', 'general-purpose', 1],
    ]);
    expect(s.main.replies).toBe(6);
    expect(s.total.replies).toBe(9);
    expect(s.byModel.map((m) => m.key)).toEqual([
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
    ]);
    expect(readSessionSpend(db, CART).total.cost).toBeCloseTo(s.total.cost, 12);
    expect((await app.request('/api/sessions/nope/spend')).status).toBe(404);
  });

  test('a range is checked: real days, from before to, at most 400 days', async () => {
    for (const bad of [
      'from=2026-02-30&to=2026-03-01',
      `from=${DAY0}&to=2020-01-01`,
      'from=2024-01-01&to=2026-01-01',
    ]) {
      expect((await app.request(`/api/usage/history?${bad}`)).status).toBe(400);
    }
  });
});

describe('what a row costs', () => {
  const row = (model: string) => {
    const total = noSpendTotals();
    const none = { cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRewrite: 0, webSearch: 0 };
    addRow(total, {
      model,
      rate: '',
      replies: 1,
      input: 1000,
      output: 2000,
      toolCalls: 0,
      workMs: 0,
      ...none,
    });
    return total;
  };

  test('a model with a price costs something; one without is unpriced, never free', () => {
    // 1,000 in and 2,000 out: 0.004 + 0.04 and 0.002 + 0.02.
    expect(row('claude-opus-5-6')).toMatchObject({ unpriced: 0 });
    expect(row('claude-opus-5-6').cost).toBeCloseTo(0.044, 9);
    expect(row('claude-sonnet-5-6').cost).toBeCloseTo(0.022, 9);
    expect(row('claude-opus-9')).toMatchObject({ cost: 0, unpriced: 3000, output: 2000 });
  });
});

describe('nothing used', () => {
  test('a new store says so; a quiet range of a used one does not', () => {
    const fresh = open(join(HOME, 'unused.db'));
    expect(usageHistory(fresh, DAY0, DAY0, T0).nothingYet).toBe(true);
    const quiet = usageHistory(db, '2020-01-01', '2020-01-02', T0);
    expect(quiet.days).toEqual([]);
    expect(quiet.nothingYet).toBeUndefined();
  });
});

describe('retention', () => {
  /** The reviewer's cost per day (src/core/review-schedule.ts) against the page's days. */
  const costsMatch = (from: string, to: string, now: number) => {
    const { days } = usageHistory(db, from, to, now);
    expect(days.length).toBeGreaterThan(0);
    expect(dayCosts(db, from, to, now)).toEqual(new Map(days.map((d) => [d.day, d.total.cost])));
  };

  /** What each day went to adds up: to the day's total, and over the days to each split's rows. */
  const partsMatch = (from: string, to: string, now: number) => {
    const u = usageHistory(db, from, to, now);
    expect(u.days.length).toBeGreaterThan(0);
    for (const [split, groups] of [
      ['project', u.byProject],
      ['model', u.byModel],
      ['kind', u.byKind],
    ] as const) {
      for (const d of u.days) {
        const parts = d.parts?.[split] ?? [];
        expect(parts.reduce((sum, p) => sum + p.cost, 0)).toBeCloseTo(d.total.cost, 9);
        expect(parts.reduce((sum, p) => sum + p.tokens, 0)).toBe(tokensOf(d.total));
        // Most first, and none that used nothing.
        expect(parts.map((p) => p.cost)).toEqual(parts.map((p) => p.cost).sort((a, b) => b - a));
        expect(parts.every((p) => p.cost > 0 || p.tokens > 0)).toBe(true);
      }
      for (const g of groups) {
        const over = u.days.flatMap((d) => d.parts?.[split].filter((p) => p.key === g.key) ?? []);
        expect(over.reduce((sum, p) => sum + p.cost, 0)).toBeCloseTo(g.total.cost, 9);
      }
    }
  };

  test('per-session rows go after usageSessionKeepDays; the day totals stay', () => {
    costsMatch(DAY0, nextDay(nextDay(DAY0)), T0 + 3 * 86_400_000);
    partsMatch(DAY0, nextDay(nextDay(DAY0)), T0 + 3 * 86_400_000);
    const totals = daily();
    setSettings(db, { usageSessionKeepDays: 30 });
    forgetCutoff();
    const later = T0 + 40 * 86_400_000;
    expect(pruneHistory(db, later)).toBeGreaterThan(0);
    expect(db.select().from(t.usageHistory).all()).toEqual([]);
    expect(db.select().from(t.usageAgents).all()).toEqual([]);
    expect(daily()).toEqual(totals);
    // The range still answers from the day totals, with no sessions to name.
    const u = usageHistory(db, DAY0, DAY0, later);
    expect(u.total.replies).toBe(10);
    expect(u.sessions).toBeNull();
    expect(u.topSessions).toEqual([]);
    costsMatch(DAY0, nextDay(nextDay(DAY0)), later);
    partsMatch(DAY0, nextDay(nextDay(DAY0)), later);
  });
});
