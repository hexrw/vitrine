// What one build of the two session lists reads (src/core/store.ts, src/core/hosted-rows.ts): each
// part, read for every session at once or kept from the build before, says to the byte what it says
// read session by session with nothing kept; what changed for one session shows in the next answer,
// and changes no other's row; and the parts' times are inside their route's (src/core/timed.ts).
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { activityBriefs, PARSER_VERSION } from '../src/core/activity.ts';
import { waitingCounts } from '../src/core/answers.ts';
import { checkBrief, checkBriefs, checksSince, isGated } from '../src/core/checks.ts';
import { forgetPoints, hookPointFile } from '../src/core/compact.ts';
import { type Db, newId, open } from '../src/core/db.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { createRecord, listRecords, openCounts } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { forgetLive, readLive } from '../src/core/sessions.ts';
import * as store from '../src/core/store.ts';
import { setPartSink } from '../src/core/timed.ts';
import { writeState } from '../src/hooks/state.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { LoadLog } from '../src/server/load-log.ts';
import type { BoardResponse, SessionCard, SessionStatus } from '../src/shared/types.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-list-builds-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
const CLAUDE = join(ROOT, 'claude');
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = CLAUDE;
const CWD = join(ROOT, 'work', 'shop');
const MODEL = 'claude-opus-5-5';

/** At work, with a bit of everything; done and checked; waiting; from before checks; empty. */
const WORKS = 'aaaaaaaa-1111-4222-8333-444444444444';
const DONE = 'bbbbbbbb-1111-4222-8333-444444444444';
const WAITS = 'cccccccc-1111-4222-8333-444444444444';
const OLD = 'dddddddd-1111-4222-8333-444444444444';
const EMPTY = 'eeeeeeee-1111-4222-8333-444444444444';
const ALL = [WORKS, DONE, WAITS, OLD, EMPTY];

let db: Db;
let made = 0;

function record(
  sessionId: string,
  kind: string,
  state: string,
  data: object = {},
  over: Partial<typeof t.workRecords.$inferInsert> = {},
): void {
  made++;
  const at = 1_000_000 + made;
  db.insert(t.workRecords)
    .values({
      id: newId(),
      sessionId,
      kind,
      state,
      text: `${kind} ${made}`,
      data: JSON.stringify(data),
      // Against the order they were made in: position goes first.
      position: 100 - made,
      createdBy: 'agent',
      updatedBy: 'agent',
      createdAt: at,
      updatedAt: at,
      closedAt: state === 'open' ? null : at,
      ...over,
    })
    .run();
}

function item(sessionId: string, kind: string, over: Partial<typeof t.items.$inferInsert> = {}) {
  made++;
  db.insert(t.items)
    .values({ sessionId, kind, title: `${kind} ${made}`, createdAt: 2_000_000 + made, ...over })
    .run();
}

beforeAll(() => {
  db = open();
  mkdirSync(CWD, { recursive: true });
  mkdirSync(join(CLAUDE, 'sessions'), { recursive: true });
  const now = Date.now();
  for (const id of ALL) store.ensureSession(db, id, { cwd: CWD });
  const set = (id: string, values: Partial<typeof t.sessions.$inferInsert>) =>
    db
      .update(t.sessions)
      .set({ startedAt: now, status: 'ended', ...values })
      .where(eq(t.sessions.id, id))
      .run();
  set(WORKS, { status: 'busy', viewedAt: 2_000_003 });
  set(DONE, { summary: 'The coupon is rounded once.' });
  set(WAITS, { status: 'waiting', waitingFor: 'input needed', viewedAt: null });
  set(OLD, { startedAt: (checksSince(db) ?? now) - 60_000 });
  set(EMPTY, {});

  for (const id of [WORKS, DONE, WAITS]) {
    db.insert(t.activity)
      .values({ sessionId: id, version: PARSER_VERSION, firstPrompt: `Fix  the\ncart (${id})` })
      .run();
    const files = id === DONE ? ['/a.ts', '/b.ts', '/c.ts'] : ['/a.ts'];
    db.insert(t.activityFiles)
      .values(files.map((path) => ({ sessionId: id, path })))
      .run();
  }
  const pull = (n: number) => `https://github.com/example/shop/pull/${n}`;
  db.insert(t.activityRefs)
    .values([
      { sessionId: DONE, kind: 'pr', value: pull(1), created: 1 },
      { sessionId: DONE, kind: 'pr', value: pull(2), created: 0 },
      { sessionId: DONE, kind: 'link', value: 'https://example.com', created: 1 },
      { sessionId: WORKS, kind: 'pr', value: pull(3), created: 1 },
      { sessionId: WORKS, kind: 'pr', value: pull(4), created: 1 },
      // One of a session with nothing else read.
      { sessionId: EMPTY, kind: 'pr', value: pull(5), created: 1 },
    ])
    .run();

  item(WORKS, 'image', { objectKey: 'one.png', thumbKey: 'one-small.png' });
  item(WORKS, 'video', { objectKey: 'clip.mp4', posterKey: 'clip.png' });
  item(WORKS, 'video', { objectKey: 'bare.mp4' });
  item(WORKS, 'note', { body: 'A long plan. '.repeat(3000) });
  item(WORKS, 'image', { objectKey: 'gone.png', trashedAt: 5 });
  item(DONE, 'note', { body: 'Notes.' });
  item(DONE, 'image', { objectKey: 'two.png' });
  item(WAITS, 'image', { objectKey: null });
  item(WAITS, 'image', { objectKey: 'three.png' });

  record(WORKS, 'goal', 'open');
  record(WORKS, 'criterion', 'open');
  record(WORKS, 'verification', 'passed', { method: 'test', command: 'bun test cart' });
  record(WORKS, 'verification', 'failed', { method: 'browser', at: '/cart' });
  record(WORKS, 'question', 'open');
  record(WORKS, 'question', 'answered', { delivery: { state: 'waiting', via: 'next' } });
  record(WORKS, 'action', 'open');
  record(WORKS, 'action', 'open');
  record(WORKS, 'action', 'done');
  record(DONE, 'verification', 'passed', { method: 'test', command: 'bun  test cart' });
  record(DONE, 'verification', 'passed', { method: 'test', command: 'bun test cart' });
  record(DONE, 'verification', 'passed', { method: 'browser', at: '/cart' });
  record(DONE, 'verification', 'passed', { method: 'other', notVerified: true, why: 'No key' });
  record(DONE, 'goal', 'met');
  record(DONE, 'decision', 'made', { why: 'It is simpler' });
  record(DONE, 'question', 'answered', { delivery: { state: 'delivered', via: 'now' } });
  record(WAITS, 'verification', 'passed', { method: 'code' });
  record(WAITS, 'human', 'done', { category: 'rejected' }, { createdBy: 'owner' });
  record(WAITS, 'question', 'answered', { delivery: { state: 'sending', via: 'now' } });
  record(WAITS, 'question', 'open');
  record(OLD, 'verification', 'passed', { method: 'test' });
  record(OLD, 'action', 'open');
});

afterEach(() => setPartSink(null));

afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
  for (const [name, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const same = (one: unknown, other: unknown) =>
  expect(JSON.stringify(one)).toBe(JSON.stringify(other));
const byId = <V>(map: ReadonlyMap<string, V>) => ALL.map((id) => [id, map.get(id) ?? null]);

describe("the board's parts, read for every session at once", () => {
  test("each session's check state is the one its own records give", () => {
    const own = (id: string) => {
      const row = store.getSession(db, id);
      if (!row || !isGated(row.startedAt, checksSince(db))) return null;
      const records = listRecords(db, id).filter((r) =>
        ['verification', 'human', 'goal'].includes(r.kind),
      );
      return checkBrief(records, row.summary, row.status as SessionStatus);
    };
    const briefs = checkBriefs(db, null);
    same(
      byId(briefs),
      ALL.map((id) => [id, own(id)]),
    );
    expect(briefs.get(DONE)).toMatchObject({ state: 'verified', ran: 1, seen: 1, notChecked: 1 });
    expect(briefs.get(WORKS)).toMatchObject({ state: 'verified', waiting: false });
    expect(briefs.get(WAITS)?.state).toBe('wrong');
    expect(briefs.has(OLD)).toBe(false);
    same(checkBriefs(db, [DONE]).get(DONE), briefs.get(DONE));
  });

  test('open questions, open action items and waiting answers are counted as from all records', () => {
    const rows = db.select().from(t.workRecords).all();
    const counted = (keep: (row: (typeof rows)[number]) => boolean) =>
      ALL.map((id) => [id, rows.filter((r) => r.sessionId === id && keep(r)).length || null]);
    const open = (kind: string) => counted((r) => r.kind === kind && r.closedAt === null);
    same(byId(openCounts(db, 'question')), open('question'));
    same(byId(openCounts(db, 'action')), open('action'));
    same(
      byId(waitingCounts(db)),
      counted((r) => r.kind === 'question' && /"state":"(waiting|sending)"/.test(r.data ?? '')),
    );
    expect(openCounts(db, 'action').get(WORKS)).toBe(2);
    // Of some sessions: theirs alone, the same.
    same([...openCounts(db, 'action', [OLD])], [[OLD, 1]]);
    same([...waitingCounts(db, [WAITS, EMPTY])], [[WAITS, 1]]);
    expect(openCounts(db, 'action', []).size).toBe(0);
  });

  test("a session's files and the one pull request it opened, of all sessions or some", () => {
    const all = activityBriefs(db);
    expect(all.get(DONE)).toMatchObject({
      files: 3,
      prUrl: 'https://github.com/example/shop/pull/1',
    });
    // Two opened: none is the one.
    expect(all.get(WORKS)).toMatchObject({ files: 1, prUrl: null });
    expect(all.has(EMPTY)).toBe(false);
    for (const id of ALL) same(activityBriefs(db, [id]).get(id), all.get(id));
  });

  test("items, those new since the owner looked and the covers, as from the items' own rows", () => {
    const rows = db.select().from(t.items).all();
    for (const card of store.listSessions(db)) {
      const own = rows.filter((r) => r.sessionId === card.id && r.trashedAt === null);
      const counts: Record<string, number> = {};
      for (const kind of own.map((r) => r.kind).sort()) counts[kind] = (counts[kind] ?? 0) + 1;
      same(card.counts, counts);
      expect(card.lastItemAt).toBe(Math.max(0, ...own.map((r) => r.createdAt ?? 0)));
      const seen = store.getSession(db, card.id)?.viewedAt ?? null;
      expect(card.newItems).toBe(
        own.filter((r) => seen === null || (r.createdAt ?? 0) > seen).length,
      );
    }
    const [works] = store.listSessions(db, { ids: [WORKS] });
    expect(works?.counts).toEqual({ image: 1, note: 1, video: 2 });
    expect(works?.covers).toEqual(['clip.png', 'one-small.png']);
  });
});

describe('what a build asks the store', () => {
  /** The statements prepared while `run` runs. */
  const asked = (run: () => unknown): string[] => {
    const prepared = spyOn(db.sqlite, 'prepare');
    try {
      run();
      return prepared.mock.calls.map(([sql]) => String(sql));
    } finally {
      prepared.mockRestore();
    }
  };

  test('finds records and refs by session and kind, never by reading the whole table', () => {
    const statements = asked(() => {
      openCounts(db, 'question');
      waitingCounts(db);
      waitingCounts(db, [WORKS, DONE]);
      activityBriefs(db);
    }).filter((sql) => /from "(work_records|activity_refs)"/.test(sql));
    expect(statements).toHaveLength(4);
    for (const sql of statements) {
      const plan = db.sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[];
      const steps = plan.map((step) => step.detail).join('\n');
      expect(steps).toMatch(
        /SEARCH (work_records|activity_refs) USING INDEX \S+ \(session_id=\? AND kind=\?\)/,
      );
      expect(steps).not.toMatch(/SCAN (work_records|activity_refs)/);
    }
  });

  test('is as many statements however many sessions have checks', () => {
    // Its caches read a transcript's saved state for each that changed: none has one here.
    const few = asked(() => store.listSessions(db, { ids: [DONE] })).length;
    expect(asked(() => store.listSessions(db, { ids: [DONE, EMPTY, OLD] }))).toHaveLength(few);
    const one = asked(() => checkBriefs(db, [DONE]));
    expect(asked(() => checkBriefs(db, [DONE, WORKS, WAITS]))).toHaveLength(one.length);
  });
});

describe("the board's answer", () => {
  const app = () => createApp({ db, hub: new ChangeHub(), webRoot: join(ROOT, 'web') });
  const cards = async (on: ReturnType<typeof app>) => {
    const res = await on.request('/api/sessions');
    expect(res.status).toBe(200);
    const body = (await res.json()) as BoardResponse;
    return new Map(body.sessions.map((s) => [s.id, s]));
  };

  test('has each card as a list of that session alone has it', async () => {
    const all = await cards(app());
    expect([...all.keys()].sort()).toEqual([...ALL].sort());
    for (const id of ALL) same(all.get(id), store.listSessions(db, { ids: [id] })[0]);
  });

  test("a change to one session shows in the next answer, and in no other's card", async () => {
    const on = app();
    let was = await cards(on);
    /** Makes a change to a session and returns its card before and after. */
    const change = async (id: string, act: () => void): Promise<[SessionCard, SessionCard]> => {
      act();
      const now = await cards(on);
      for (const other of ALL) if (other !== id) same(now.get(other), was.get(other));
      const pair = [was.get(id), now.get(id)];
      was = now;
      return pair as [SessionCard, SessionCard];
    };
    const [none, checked] = await change(EMPTY, () => {
      createRecord(
        db,
        EMPTY,
        {
          kind: 'verification',
          text: 'The till adds up',
          method: 'test',
          command: 'bun test till',
          state: 'passed',
        },
        'agent',
      );
    });
    expect([none.checks, checked.checks?.state]).toEqual([null, 'verified']);
    const [, asked] = await change(EMPTY, () => record(EMPTY, 'question', 'open'));
    expect(asked.openQuestions).toBe(1);
    const [, settled] = await change(EMPTY, () => {
      db.update(t.workRecords)
        .set({ state: 'answered', closedAt: 7, data: '{"delivery":{"state":"waiting"}}' })
        .where(and(eq(t.workRecords.sessionId, EMPTY), eq(t.workRecords.kind, 'question')))
        .run();
    });
    expect([settled.openQuestions, settled.answersWaiting]).toEqual([0, 1]);
    const [, shown] = await change(EMPTY, () => item(EMPTY, 'image', { objectKey: 'till.png' }));
    expect([shown.counts, shown.newItems, shown.covers]).toEqual([{ image: 1 }, 1, ['till.png']]);
    const [, trashed] = await change(EMPTY, () => {
      db.update(t.items).set({ trashedAt: 9 }).where(eq(t.items.sessionId, EMPTY)).run();
    });
    expect([trashed.counts, trashed.newItems, trashed.covers]).toEqual([{}, 0, []]);
  });

  test("its parts' times are inside its route's, under fixed names", async () => {
    const log = new LoadLog({ write: () => {} });
    log.nameRoutes([{ path: '/api/sessions' }]);
    setPartSink((name, ms) => log.part(name, ms));
    const on = app();
    await log.request('GET', '/api/sessions', () => on.request('/api/sessions'));
    // Outside such a route the same code counts for none.
    store.listSessions(db);
    const { busiest = [], parts = [] } = log.summary();
    expect(busiest.map((b) => b.name)).toEqual(['GET /api/sessions']);
    expect(parts).toHaveLength(10);
    for (const p of parts) expect(p).toMatchObject({ name: expect.stringMatching(/^sessions: /) });
    expect(parts.every((p) => p.runs === 1)).toBe(true);
    expect(parts.reduce((sum, p) => sum + p.ms, 0)).toBeLessThanOrEqual(busiest[0]?.ms ?? 0);
  });
});

describe('the hosted rows, with what was read from small files kept', () => {
  const LONG_AGO = new Date(Date.now() - 600_000);
  const age = (path: string) => utimesSync(path, LONG_AGO, LONG_AGO);
  const live = join(CLAUDE, 'sessions', `${process.pid}.json`);
  /** Claude Code's live file, of this process: that session runs elsewhere. */
  const runs = (sessionId: string) =>
    writeFileSync(
      live,
      JSON.stringify({ pid: process.pid, sessionId, cwd: CWD, status: 'idle', updatedAt: 5 }),
    );
  /** The window the session's hooks found. */
  const window = (size: number) =>
    writeState(DONE, 'compact.json', JSON.stringify({ model: MODEL, window: size, autoAt: null }));

  test('are to the byte those of a first read, and a change to either file shows at once', () => {
    const transcript = join(ROOT, `${DONE}.jsonl`);
    writeFileSync(
      transcript,
      `${JSON.stringify({
        type: 'assistant',
        isSidechain: false,
        message: {
          model: MODEL,
          role: 'assistant',
          content: [{ type: 'text', text: 'Done.' }],
          usage: { input_tokens: 4, cache_read_input_tokens: 50_000, output_tokens: 5 },
        },
        timestamp: '2026-12-10T10:00:00.000Z',
      })}\n`,
    );
    db.insert(t.transcripts).values({ path: transcript, sessionId: DONE }).run();
    const hosted = [WORKS, DONE, null].map((claudeSessionId) =>
      toHosted(
        createHosted(db, {
          cwd: CWD,
          claudeSessionId,
          state: 'sleeping',
          origin: 'new',
          title: null,
        }),
      ),
    );
    runs(WORKS);
    window(200_000);
    age(live);
    age(hookPointFile(DONE) ?? '');
    const now = Date.now();
    const rows = () => withBoardFacts(db, hosted, now);
    const first = rows();
    const kept = rows();
    forgetLive();
    forgetPoints();
    same(kept, first);
    same(rows(), first);
    expect(first.map((r) => r.liveElsewhere)).toEqual([true, false, false]);
    expect(first.map((r) => r.context?.window ?? null)).toEqual([null, 200_000, null]);

    // Files of the same length, each written right after the other.
    for (const [id, elsewhere] of [
      [DONE, [false, true, false]],
      [WORKS, [true, false, false]],
      [EMPTY, [false, false, false]],
    ] as const) {
      runs(id);
      expect(rows().map((r) => r.liveElsewhere)).toEqual([...elsewhere]);
    }
    for (const size of [300_000, 400_000]) {
      window(size);
      expect(rows()[1]?.context?.window).toBe(size);
    }
    rmSync(live);
    expect(rows().some((r) => r.liveElsewhere)).toBe(false);
  });

  test("a caller that changes a live record changes no other's", () => {
    runs(WORKS);
    age(live);
    const mine = readLive().get(WORKS);
    if (mine) mine.status = 'busy';
    expect(readLive().get(WORKS)?.status).toBe('idle');
    rmSync(live);
  });
});
