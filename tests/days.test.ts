import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dayOf, daysBetween, nextDay } from '../src/core/calendar.ts';
import { dayView, MAX_MILESTONES } from '../src/core/days.ts';
import { type Db, newId, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { DaysResponse } from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-days-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SHOP = '/Users/me/Work/shop';
const BLOG = '/Users/me/Work/blog';
const CART = 'aaaaaaaa-4444-4000-8000-000000000001';
const POST = 'bbbbbbbb-4444-4000-8000-000000000002';
const CHATTY = 'cccccccc-4444-4000-8000-000000000003';
const min = (m: number) => T0 + m * 60_000;
const DAY = dayOf(T0);

const C = lines({ sessionId: CART, cwd: SHOP });
const CART_LINES = [
  C.typed(0, 'Fix the cart totals'),
  C.tool(2, 'b1', 'Bash', { command: 'bun test tests/cart.test.ts' }),
  C.result(2, 'b1', ' 4 pass\n 0 fail\n'),
  C.tool(3, 'b2', 'Bash', { command: 'git commit -m "fix(cart): round once"' }),
  C.result(3, 'b2', '[feat/SHOP-42-cart 1a2b3c4] fix(cart): round once'),
  C.tool(4, 'b3', 'Bash', { command: 'gh pr create --title "Fix the cart" --body x' }),
  C.result(4, 'b3', 'https://github.com/acme/shop/pull/7'),
  C.tool(5, 'q1', 'AskUserQuestion', {
    questions: [{ question: 'Merge now?', options: [{ label: 'Yes' }] }],
  }),
  C.answer(6, 'q1', 'answered', {
    toolUseResult: { questions: [], answers: { 'Merge now?': 'Yes' }, annotations: {} },
  }),
  C.typed(7, 'thanks'),
  C.turn(8, 300_000),
];
const P = lines({ sessionId: POST, cwd: BLOG, branch: 'main' });
const POST_LINES = [
  P.typed(20, 'Write the post'),
  P.said(21, 'p1', 'Drafted.'),
  P.turn(22, 60_000),
];
const Q = lines({ sessionId: CHATTY, cwd: BLOG, branch: 'main' });
// The next day, more prompts than a day shows.
const CHATTY_LINES = Array.from({ length: MAX_MILESTONES + 50 }, (_, i) =>
  Q.typed(24 * 60 + 30 + i * 0.01, `prompt ${i}`),
);

let db: Db;
let app: ReturnType<typeof createApp>;

function write(cwd: string, id: string, values: unknown[]) {
  const dir = join(CLAUDE, 'projects', encodeCwd(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.jsonl`), jsonl(values));
}

beforeAll(async () => {
  db = open();
  write(SHOP, CART, CART_LINES);
  write(BLOG, POST, POST_LINES);
  write(BLOG, CHATTY, CHATTY_LINES);
  for (const [id, cwd] of [
    [CART, SHOP],
    [POST, BLOG],
    [CHATTY, BLOG],
  ] as const) {
    store.ensureSession(db, id, { cwd });
    indexSession(db, id, cwd);
  }
  const item = await store.addItem(db, POST, { kind: 'note', title: 'Outline', body: 'x' });
  db.update(t.items)
    .set({ createdAt: min(23) })
    .where(eq(t.items.id, item))
    .run();
  const now = min(24);
  db.insert(t.workRecords)
    .values({
      id: newId(),
      sessionId: CART,
      kind: 'verification',
      state: 'passed',
      text: 'Totals checked in the browser',
      data: JSON.stringify({ method: 'browser' }),
      position: 1,
      createdBy: 'agent',
      updatedBy: 'agent',
      createdAt: now,
      updatedAt: now,
      closedAt: now,
    })
    .run();
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
  // A new store takes over 50 migrations, each written to disk: past the default 5 s on a busy CI.
}, 30_000);

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('the day view', () => {
  test("each day's sessions with their work, most work first", () => {
    const day = dayView(db, DAY, DAY).days[0]!;
    expect(day.day).toBe(DAY);
    expect(day.sessions.map((s) => [s.sessionId, s.project, s.workMs, s.commits, s.items])).toEqual(
      [
        [CART, 'shop', 300_000, 1, 0],
        [POST, 'blog', 60_000, 0, 1],
      ],
    );
    expect(day.sessions[0]).toMatchObject({
      firstPrompt: 'Fix the cart totals',
      prompts: 2,
      firstAt: min(0),
    });
    expect(day.workMs).toBe(360_000);
  });

  test('milestones across projects in order: start, checks, commits, pull requests, decisions, items, records', () => {
    const day = dayView(db, DAY, DAY).days[0]!;
    const cart = day.milestones.filter((m) => m.sessionId === CART);
    expect(cart.map((m) => [m.kind, m.text])).toEqual([
      ['start', 'Fix the cart totals'],
      ['test', 'bun test tests/cart.test.ts'],
      ['commit', 'fix(cart): round once'],
      ['pr', 'Fix the cart'],
      ['decision', 'Merge now?'],
      ['prompt', 'thanks'],
      ['record', 'Totals checked in the browser'],
    ]);
    expect(cart[1]?.status).toBe('passed');
    expect(cart[4]?.decision).toEqual({ kind: 'question', outcome: 'answered' });
    expect(cart[6]).toMatchObject({ recordKind: 'verification', recordState: null });
    const post = day.milestones.filter((m) => m.sessionId === POST);
    expect(post.map((m) => m.kind)).toEqual(['start', 'item']);
    expect(post[1]).toMatchObject({ itemKind: 'note', text: 'Outline' });
    const at = day.milestones.map((m) => m.at);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  test("past the cap, prompts after each session's first are left out", () => {
    const day = dayView(db, nextDay(DAY), nextDay(DAY)).days[0]!;
    expect(day.milestones.map((m) => m.kind)).toEqual(['start']);
    expect(day.omitted).toBe(MAX_MILESTONES + 49);
    expect(day.sessions[0]).toMatchObject({ sessionId: CHATTY, prompts: MAX_MILESTONES + 50 });
  });

  test('a range has every day, empty ones included', () => {
    const to = nextDay(nextDay(DAY));
    const view = dayView(db, DAY, to);
    expect(view.days.map((d) => [d.day, d.sessions.length])).toEqual([
      [DAY, 2],
      [nextDay(DAY), 1],
      [to, 0],
    ]);
    expect(daysBetween(DAY, to)).toHaveLength(3);
  });

  test("an item milestone carries its picture's key and size; other milestones none", async () => {
    const day = nextDay(nextDay(nextDay(DAY)));
    const start = min(3 * 24 * 60 + 60);
    const picture = async (
      kind: string,
      title: string,
      minute: number,
      set: Partial<typeof t.items.$inferInsert>,
    ) => {
      const id = await store.addItem(db, POST, { kind: 'note', title, body: 'x' });
      db.update(t.items)
        .set({ kind, createdAt: start + minute * 60_000, ...set })
        .where(eq(t.items.id, id))
        .run();
    };
    await picture('image', 'Shot', 1, {
      objectKey: 'shot.png',
      thumbKey: 'shot.thumb.jpg',
      width: 1600,
      height: 1000,
      thumbWidth: 480,
      thumbHeight: 300,
    });
    await picture('image', 'Icon', 2, { objectKey: 'icon.png', width: 64, height: 32 });
    await picture('video', 'Flow', 3, {
      objectKey: 'flow.mp4',
      posterKey: 'flow.jpg',
      width: 1280,
    });
    await picture('note', 'Words', 4, {});
    const items = dayView(db, day, day).days[0]!.milestones.filter((m) => m.kind === 'item');
    expect(items.map((m) => [m.text, m.thumb])).toEqual([
      ['Shot', { key: 'shot.thumb.jpg', width: 480, height: 300 }],
      ['Icon', { key: 'icon.png', width: 64, height: 32 }],
      ['Flow', { key: 'flow.jpg', width: 1280, height: null }],
      ['Words', null],
    ]);
    const cart = dayView(db, DAY, DAY).days[0]!.milestones.filter((m) => m.sessionId === CART);
    expect(cart.every((m) => m.thumb === null)).toBe(true);
  });
});

describe('GET /api/days', () => {
  test('a range, today by default, a 400 for a bad or too long one', async () => {
    const res = await app.request(`/api/days?from=${DAY}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as DaysResponse;
    expect(body.days.map((d) => d.day)).toEqual([DAY]);
    const today = (await (await app.request('/api/days')).json()) as DaysResponse;
    expect(today.from).toBe(dayOf(Date.now()));
    for (const bad of ['?from=yesterday', '?from=2026-02-30', '?from=2026-01-01&to=2026-02-15']) {
      expect((await app.request(`/api/days${bad}`)).status).toBe(400);
    }
  });
});
