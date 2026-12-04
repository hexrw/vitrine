import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dayOf } from '../src/core/calendar.ts';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import { sessionReport } from '../src/core/reports.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { sessionUsage, usageRollup } from '../src/core/usage.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  ReportResponse,
  SessionUsageResponse,
  UsageRollupResponse,
} from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-report-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SHOP = '/Users/me/Work/shop';
const BLOG = '/Users/me/Work/blog';
const SID = 'aaaaaaaa-2222-4000-8000-000000000001';
const BIG = 'bbbbbbbb-2222-4000-8000-000000000002';
const OTHER = 'cccccccc-2222-4000-8000-000000000003';
const FLOW = 'dddddddd-2222-4000-8000-000000000004';
const SECRET = 'sk-ant-abcdefghijklmnopqrstuvwxyz012345';
const min = (m: number) => T0 + m * 60_000;
const DAY = 24 * 60;

const long = (word: string) =>
  `${word}: ${'the cart totals now round once at checkout. '.repeat(6)}`;
const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  usage: {
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
  },
});

const L = lines({ sessionId: SID, cwd: SHOP });
const A = lines({ sessionId: SID, cwd: SHOP, sidechain: true });
const MAIN = [
  L.typed(0, 'Do A'),
  // One reply written as two lines that repeat its usage: counted once.
  L.assistant(1, 'm1', { type: 'thinking', thinking: 'hmm' }, usage(5, 100, 1000, 200)),
  L.said(1, 'm1', long('Report A'), usage(5, 100, 1000, 200)),
  L.said(2, 'm2', 'Done.', usage(3, 5, 1200, 0)),
  L.turn(3, 120_000),
  L.typed(10, 'Do B'),
  // Older Claude Code streamed growing figures: the largest counts.
  L.said(11, 'm3', long('Report B'), usage(2, 10)),
  L.said(11, 'm3', `Key ${SECRET}`, usage(2, 50)),
  L.turn(12, 60_000),
  L.typed(20, 'Do C'),
  L.said(21, 'm4', 'Short.', usage(1, 4)),
  L.turn(22, 1_000),
  // The next day, a turn still in progress, with another model.
  L.typed(DAY, 'Do D'),
  L.said(DAY + 1, 'm5', long('Report D, part one'), {
    model: 'claude-sonnet-5-5',
    ...usage(7, 70),
  }),
  L.said(DAY + 1, 'm5', 'and part two.', { model: 'claude-sonnet-5-5', ...usage(7, 70) }),
  L.said(DAY + 2, 'm6', 'x', { model: '<synthetic>', ...usage(100, 100) }),
];
const AGENT = [
  A.typed(5, 'Help'),
  A.said(6, 'a1', long('A subagent reply'), { model: 'claude-haiku-5-5', ...usage(9, 90, 10, 1) }),
];

const B = lines({ sessionId: BIG, cwd: SHOP, branch: 'main' });
const BIG_LINES = [
  B.typed(0, 'Write it all'),
  B.said(1, 'b1', 'word '.repeat(5000)),
  B.turn(2, 10),
];

const O = lines({ sessionId: OTHER, cwd: BLOG, branch: 'main' });
const OTHER_LINES = [
  // Mentions another session's ticket: a link, but not its own work item.
  O.typed(0, 'Blog work, unlike SHOP-42'),
  O.said(1, 'o1', 'ok', usage(1, 11)),
  O.turn(2, 30_000),
];

const F = lines({ sessionId: FLOW, cwd: BLOG, branch: 'main' });
const W = lines({ sessionId: FLOW, cwd: BLOG, branch: 'main', sidechain: true });

let db: Db;
let app: ReturnType<typeof createApp>;

function write(cwd: string, id: string, values: unknown[]) {
  const dir = join(CLAUDE, 'projects', encodeCwd(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.jsonl`), jsonl(values));
}

beforeAll(() => {
  db = open();
  write(SHOP, SID, MAIN);
  mkdirSync(join(CLAUDE, 'projects', encodeCwd(SHOP), SID, 'subagents'), { recursive: true });
  writeFileSync(
    join(CLAUDE, 'projects', encodeCwd(SHOP), SID, 'subagents', 'agent-x.jsonl'),
    jsonl(AGENT),
  );
  write(SHOP, BIG, BIG_LINES);
  write(BLOG, OTHER, OTHER_LINES);
  // A workflow's agents live a folder deeper than other subagents.
  write(BLOG, FLOW, [F.typed(0, 'Review it')]);
  const runs = join(CLAUDE, 'projects', encodeCwd(BLOG), FLOW, 'subagents', 'workflows', 'wf_1');
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, 'agent-w1.jsonl'), jsonl([W.said(1, 'w1', 'Checked.', usage(4, 40))]));
  store.ensureSession(db, SID, { cwd: SHOP, name: 'SHOP-42 cart' });
  store.ensureSession(db, BIG, { cwd: SHOP });
  store.ensureSession(db, OTHER, { cwd: BLOG });
  store.ensureSession(db, FLOW, { cwd: BLOG });
  for (const [id, cwd] of [
    [SID, SHOP],
    [BIG, SHOP],
    [OTHER, BLOG],
    [FLOW, BLOG],
  ] as const) {
    indexSession(db, id, cwd);
  }
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const ready = 'ready' as const;

describe('reports', () => {
  test('the newest report is the turn in progress; earlier turns keep theirs, short closings are not reports', () => {
    const r = sessionReport(db, SID, ready);
    expect(r.report).toMatchObject({ at: min(DAY + 1), turnAt: min(DAY), clipped: false });
    expect(r.report?.text).toBe(`${long('Report D, part one').trim()}\n\nand part two.`);
    expect(r.previous.map((p) => [p.at, p.turnAt, p.text.slice(0, 8)])).toEqual([
      [min(11), min(10), 'Report B'],
      [min(1), min(0), 'Report A'],
    ]);
  });

  test('reports are redacted', () => {
    const b = sessionReport(db, SID, ready).previous[0]!;
    expect(b.text).not.toContain(SECRET);
    expect(b.text).toContain('[redacted]');
  });

  test('a long report is cut at 20000 characters and says so', () => {
    const r = sessionReport(db, BIG, ready);
    expect(r.report?.clipped).toBe(true);
    expect(r.report?.text.length).toBeLessThanOrEqual(20_000);
  });

  test('reading one line per step gives the same reports and usage', () => {
    const reports = sessionReport(db, SID, ready);
    const usageBefore = sessionUsage(db, SID, ready);
    db.delete(t.activity).where(eq(t.activity.sessionId, SID)).run();
    db.delete(t.activityReports).where(eq(t.activityReports.sessionId, SID)).run();
    db.delete(t.activityUsage).where(eq(t.activityUsage.sessionId, SID)).run();
    db.delete(t.activityDays).where(eq(t.activityDays.sessionId, SID)).run();
    db.delete(t.transcripts).where(eq(t.transcripts.sessionId, SID)).run();
    indexSession(db, SID, SHOP, { stepBytes: 1, stepMs: 1000, maxLine: 16 << 20 });
    const again = sessionReport(db, SID, ready);
    expect(again.report).toEqual(reports.report);
    expect(again.previous).toEqual(reports.previous);
    expect({ ...sessionUsage(db, SID, ready), now: 0 }).toEqual({ ...usageBefore, now: 0 });
  });
});

describe('usage', () => {
  test('tokens per model, each reply once, subagents included and apart, synthetic replies left out', () => {
    const u = sessionUsage(db, SID, ready);
    expect(u.models).toEqual([
      {
        model: 'claude-opus-5-5',
        replies: 4,
        input: 11,
        output: 159,
        cacheRead: 2200,
        cacheWrite: 200,
      },
      { model: 'claude-haiku-5-5', replies: 1, input: 9, output: 90, cacheRead: 10, cacheWrite: 1 },
      { model: 'claude-sonnet-5-5', replies: 1, input: 7, output: 70, cacheRead: 0, cacheWrite: 0 },
    ]);
    expect(u.total).toEqual({
      replies: 6,
      input: 27,
      output: 319,
      cacheRead: 2210,
      cacheWrite: 201,
    });
    expect(u.bySubagents).toEqual({
      replies: 1,
      input: 9,
      output: 90,
      cacheRead: 10,
      cacheWrite: 1,
    });
  });

  test("a workflow's agents count as the session's subagents", () => {
    expect(sessionUsage(db, FLOW, ready).bySubagents).toEqual({
      replies: 1,
      input: 4,
      output: 40,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  test('working time comes from the timeline, agent time adds subagents; days split them', () => {
    const u = sessionUsage(db, SID, ready);
    // A minute from each prompt to each reply; the synthetic reply does not count.
    expect(u).toMatchObject({ workMs: 300_000, agentMs: 360_000, turns: 3, prompts: 4 });
    expect(u.days.map((d) => [d.day, d.workMs, d.turns, d.prompts, d.total.output])).toEqual([
      [dayOf(min(0)), 240_000, 3, 3, 249],
      [dayOf(min(DAY)), 60_000, 0, 1, 70],
    ]);
    expect(u.activeMs).toBeGreaterThan(0);
  });

  test('roll-ups per day, project and work item', () => {
    const from = dayOf(min(0));
    const to = dayOf(min(DAY));
    const byDay = usageRollup(db, from, to, 'day');
    expect(byDay.rows.map((r) => [r.key, r.sessions])).toEqual([
      [from, 4],
      [to, 1],
    ]);
    expect(byDay.total.total.output).toBe(319 + 11 + 10 + 40);
    const byProject = usageRollup(db, from, to, 'project');
    expect(byProject.rows.map((r) => [r.label, r.sessions, r.total.output])).toEqual([
      ['shop', 2, 319 + 10],
      ['blog', 2, 11 + 40],
    ]);
    expect(usageRollup(db, '2020-01-01', '2020-01-02', 'day').rows).toEqual([]);
  });

  test('by work item, a session counts for its main work item only, so rows add up to the total', () => {
    const from = dayOf(min(0));
    const to = dayOf(min(DAY));
    const mentioned = db
      .select()
      .from(t.sessionWorkItems)
      .where(eq(t.sessionWorkItems.sessionId, OTHER))
      .all();
    expect(mentioned.map((l) => [l.main, l.source])).toEqual([[false, 'transcript']]);
    const byItem = usageRollup(db, from, to, 'workItem');
    expect(
      byItem.rows.map((r) => [r.key === 'none' ? 'none' : r.label, r.sessions, r.total.output]),
    ).toEqual([
      ['SHOP-42', 1, 319],
      ['none', 3, 10 + 11 + 40],
    ]);
    const output = byItem.rows.reduce((n, r) => n + r.total.output, 0);
    const workMs = byItem.rows.reduce((n, r) => n + r.workMs, 0);
    expect([output, workMs]).toEqual([byItem.total.total.output, byItem.total.workMs]);
    expect(byItem.rows.reduce((n, r) => n + r.sessions, 0)).toBe(byItem.total.sessions);
    expect(byItem).toMatchObject({ rowsTotal: 2, limit: null, offset: 0, rest: null });
  });

  test('a page of rows: the rest added up into one row', () => {
    const from = dayOf(min(0));
    const page = usageRollup(db, from, dayOf(min(DAY)), 'workItem', { limit: 1, offset: 0 });
    expect(page.rows.map((r) => r.label)).toEqual(['SHOP-42']);
    expect(page).toMatchObject({ rowsTotal: 2, limit: 1, offset: 0 });
    expect(page.rest).toMatchObject({ key: 'rest', sessions: 3 });
    expect(page.rest?.total.output).toBe(10 + 11 + 40);
    const past = usageRollup(db, from, dayOf(min(DAY)), 'project', { limit: 5, offset: 10 });
    expect(past).toMatchObject({ rows: [], rowsTotal: 2, offset: 2 });
    expect(past.rest?.total.output).toBe(past.total.total.output);
  });
});

describe('the API', () => {
  test('report and usage of a session', async () => {
    const report = (await (
      await app.request(`/api/sessions/${SID}/report`)
    ).json()) as ReportResponse;
    expect(report.previous).toHaveLength(2);
    const u = (await (
      await app.request(`/api/sessions/${SID}/usage`)
    ).json()) as SessionUsageResponse;
    expect(u.total.replies).toBe(6);
    expect((await app.request('/api/sessions/nope/usage')).status).toBe(404);
  });

  test('GET /api/usage: a range and a grouping, or a 400', async () => {
    const from = dayOf(min(0));
    const res = await app.request(`/api/usage?from=${from}&by=project`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as UsageRollupResponse;
    expect(body).toMatchObject({ from, to: from, by: 'project' });
    const paged = (await (
      await app.request(`/api/usage?from=${from}&by=project&limit=1&offset=1`)
    ).json()) as UsageRollupResponse;
    expect(paged).toMatchObject({ limit: 1, offset: 1, rowsTotal: 2 });
    expect(paged.rows).toHaveLength(1);
    for (const bad of [
      '?from=2026-13-01',
      '?from=2026-11-30&to=2026-11-01',
      '?by=week',
      '?from=2026-01-01&to=2026-03-01',
      '?limit=0',
      '?limit=501',
      '?offset=-1',
      '?limit=x',
    ]) {
      expect((await app.request(`/api/usage${bad}`)).status).toBe(400);
    }
  });
});
