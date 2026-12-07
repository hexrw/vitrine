import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getActivity } from '../src/core/activity.ts';
import { sessionWork } from '../src/core/browse.ts';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, Indexer, indexSession, indexStatus } from '../src/core/indexer.ts';
import { HOST } from '../src/core/paths.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { ActivityResponse, BoardResponse } from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-activity-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const CWD = '/Users/me/Work/shop';
const DIR = join(CLAUDE, 'projects', encodeCwd(CWD));
const SID = 'aaaaaaaa-1111-4222-8333-444444444444';
const FILE = join(DIR, `${SID}.jsonl`);
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const REPORT_A = 'Fixed the cart: totals are rounded once, at checkout. ';
const REPORT_B = `${'The test that failed now passes, and the PR is open for review. '.repeat(4)}`;

const L = lines({ sessionId: SID, cwd: CWD });
const A = lines({ sessionId: SID, cwd: CWD, sidechain: true });

const MAIN = [
  L.typed(0, `Fix SHOP-42: cart totals are off. The API token is ${SECRET}`),
  L.apiRequest(0),
  L.said(1, 'msg_1', 'Looking.'),
  L.tool(2, 't_w', 'Write', { file_path: `${CWD}/src/cart.ts`, content: 'export {};\n' }),
  L.result(2, 't_w', `File created successfully at: ${CWD}/src/cart.ts`),
  L.tool(3, 't_e', 'Edit', { file_path: `${CWD}/src/cart.ts`, old_string: 'a', new_string: 'b' }),
  L.tool(4, 't_r', 'Read', { file_path: `${CWD}/README.md` }),
  L.result(4, 't_r', 'x'.repeat(5000)),
  L.tool(5, 't_1', 'Bash', { command: 'bun test tests/cart.test.ts 2>&1 | tail -5' }),
  L.result(5, 't_1', ' 3 pass\n 1 fail\n'),
  L.tool(6, 't_2', 'Bash', { command: 'bun test tests/cart.test.ts 2>&1 | tail -5' }),
  L.result(6, 't_2', ' 4 pass\n 0 fail\n'),
  L.tool(7, 't_c', 'Bash', {
    command: `git add -A && git commit -q -F - <<'EOF'\nfix(cart): round totals\n\nBody.\nEOF`,
  }),
  L.result(7, 't_c', '[feat/SHOP-42-cart 1a2b3c4] fix(cart): round totals\n 1 file changed'),
  L.tool(8, 't_p', 'Bash', { command: 'gh pr create --title "Fix the cart totals" --body x' }),
  L.result(8, 't_p', 'https://github.com/acme/shop/pull/7'),
  L.tool(9, 't_a', 'Agent', { description: 'Tidy the helpers', subagent_type: 'general-purpose' }),
];
const MALFORMED = '{"type":"user","message":{"role":';
const LATER = [
  L.queued(20, 'also check the docs'),
  L.notification(21),
  L.typed(150, 'Ship it'),
  L.said(151, 'msg_final', REPORT_A),
  L.said(151, 'msg_final', REPORT_B),
  L.turn(152, 60_000),
];
const PARTIAL = JSON.stringify(L.said(153, 'msg_bye', 'Bye.'));
const AGENT = [
  A.typed(10, 'Tidy the helpers'),
  A.tool(11, 's_e', 'Edit', { file_path: `${CWD}/src/util.ts`, old_string: 'a', new_string: 'b' }),
  A.tool(12, 's_c', 'Bash', { command: 'git commit -m "chore: tidy helpers"' }),
  A.result(12, 's_c', '[feat/SHOP-42-cart 5d6e7f8] chore: tidy helpers'),
];

let db: Db;

function writeTranscript(): void {
  mkdirSync(join(DIR, SID, 'subagents'), { recursive: true });
  writeFileSync(
    FILE,
    `${jsonl(MAIN)}${MALFORMED}\n${jsonl(LATER)}${PARTIAL.slice(0, PARTIAL.length - 20)}`,
  );
  writeFileSync(join(DIR, SID, 'subagents', 'agent-a1b2c3.jsonl'), jsonl(AGENT));
}

const ready = { state: 'ready', bytesRead: 0, bytesTotal: 0 } as const;
const activity = (id = SID) => getActivity(db, id, ready);
const writes = () => (db.sqlite.query('SELECT total_changes() AS n').get() as { n: number }).n;

beforeAll(async () => {
  db = open();
  writeTranscript();
  store.ensureSession(db, SID, { cwd: CWD });
  await store.addItem(db, SID, { kind: 'note', title: 'Before and after', body: 'x' });
  db.sqlite
    .query('UPDATE items SET created_at = ? WHERE session_id = ?')
    .run(T0 + 30 * 60_000, SID);
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('indexing a transcript', () => {
  test('reads the session and its subagents into headline facts', () => {
    expect(indexStatus(db, SID, CWD).state).toBe('indexing');
    indexSession(db, SID, CWD);
    const facts = activity().facts!;
    expect(facts.firstPrompt).toStartWith('Fix SHOP-42: cart totals are off.');
    expect(facts.prompts).toBe(3);
    expect(facts.lastMessage).toBe(`${REPORT_A.trim()}\n\n${REPORT_B.trim()}`);
    expect(facts.lastMessageAt).toBe(T0 + 151 * 60_000);
    expect(facts.model).toBe('claude-opus-5-5');
    expect(facts.tools).toEqual({ Write: 1, Edit: 2, Read: 1, Bash: 5, Agent: 1 });
    expect(facts.toolCalls).toBe(10);
    expect(facts.subagents).toBe(1);
    // From each prompt or tool result to what Claude did next; the subagent's own time is agent time.
    expect(facts.workMs).toBe(600_000);
    expect(facts.agentMs).toBe(600_000 + 120_000);
    expect(facts.startedAt).toBe(T0);
    expect(facts.cwd).toBe(CWD);
    expect(indexStatus(db, SID, CWD).state).toBe('ready');
  });

  test('lists work products: files, commits, the PR, checks, branch and ticket', () => {
    const a = activity();
    expect(a.files).toEqual([
      { path: 'src/cart.ts', edits: 2, created: true, lastAt: T0 + 3 * 60_000 },
      { path: 'src/util.ts', edits: 1, created: false, lastAt: T0 + 11 * 60_000 },
    ]);
    expect(a.commits).toEqual([
      {
        at: T0 + 7 * 60_000,
        sha: '1a2b3c4',
        subject: 'fix(cart): round totals',
        branch: 'feat/SHOP-42-cart',
        bySubagent: false,
      },
      {
        at: T0 + 12 * 60_000,
        sha: '5d6e7f8',
        subject: 'chore: tidy helpers',
        branch: 'feat/SHOP-42-cart',
        bySubagent: true,
      },
    ]);
    expect(a.pullRequests).toEqual([
      {
        url: 'https://github.com/acme/shop/pull/7',
        repo: 'acme/shop',
        number: 7,
        title: 'Fix the cart totals',
        created: true,
        at: T0 + 8 * 60_000,
      },
    ]);
    expect(a.checks).toEqual([
      {
        at: T0 + 5 * 60_000,
        lastAt: T0 + 6 * 60_000,
        kind: 'test',
        command: 'bun test tests/cart.test.ts',
        status: 'passed',
        passed: 4,
        failed: 0,
        runs: 2,
        bySubagent: false,
      },
    ]);
    expect(a.branches.map((b) => b.name)).toEqual(['feat/SHOP-42-cart']);
    expect(a.tickets[0]).toMatchObject({ key: 'SHOP-42' });
  });

  test('the timeline is in order, with the idle gap and the published item', () => {
    const entries = activity().timeline.map((e) => [e.kind, e.text]);
    expect(entries).toEqual([
      ['prompt', expect.stringContaining('Fix SHOP-42')],
      ['test', 'bun test tests/cart.test.ts'],
      ['commit', 'fix(cart): round totals'],
      ['pr', 'Fix the cart totals'],
      ['subagent', 'Tidy the helpers'],
      ['commit', 'chore: tidy helpers'],
      ['prompt', 'also check the docs'],
      ['idle', null],
      ['item', 'Before and after'],
      ['prompt', 'Ship it'],
    ]);
    const idle = activity().timeline.find((e) => e.kind === 'idle')!;
    expect(idle.durationMs).toBe(129 * 60_000);
  });

  test('skips the malformed line and keeps the unfinished last line for later', () => {
    const row = db.sqlite
      .query('SELECT byte_offset, size, malformed FROM transcripts WHERE agent_id IS NULL')
      .get() as { byte_offset: number; size: number; malformed: number };
    expect(row.malformed).toBe(1);
    expect(row.size - row.byte_offset).toBe(PARTIAL.length - 20);
  });

  test('stores no secret and nothing long', () => {
    const read = (name: string) => {
      try {
        return readFileSync(join(HOME, name)).toString('latin1');
      } catch {
        return '';
      }
    };
    expect(read('vitrine.db')).not.toContain(SECRET);
    expect(read('vitrine.db-wal')).not.toContain(SECRET);
    expect(read('vitrine.db-wal').length + read('vitrine.db').length).toBeGreaterThan(0);
    expect(activity().facts!.firstPrompt).toContain('[redacted]');
    const longest = db.sqlite.query('SELECT max(length(text)) AS n FROM activity_events').get() as {
      n: number;
    };
    expect(longest.n).toBeLessThanOrEqual(280);
  });

  test('a second pass reads nothing and writes nothing', () => {
    const before = writes();
    const run = indexSession(db, SID, CWD);
    expect(run).toEqual({ steps: 1, bytes: 0, stored: false });
    expect(writes()).toBe(before);
  });

  test('appended lines are read from where it stopped, finishing the partial line', () => {
    const more = [
      L.typed(160, 'One more thing'),
      L.tool(161, 't_c2', 'Bash', { command: 'git commit -am "docs: note"' }),
      L.result(161, 't_c2', '[feat/SHOP-42-cart 9a8b7c6] docs: note'),
    ];
    appendFileSync(FILE, `${PARTIAL.slice(PARTIAL.length - 20)}\n${jsonl(more)}`);
    const run = indexSession(db, SID, CWD);
    expect(run.stored).toBe(true);
    const a = activity();
    expect(a.facts?.prompts).toBe(4);
    expect(a.commits.map((c) => c.sha)).toEqual(['1a2b3c4', '5d6e7f8', '9a8b7c6']);
    // "Bye." is short, so the last substantial reply stays the report.
    expect(a.facts?.lastMessage).toStartWith(REPORT_A.trim());
    expect(a.timeline.filter((e) => e.kind === 'prompt')).toHaveLength(4);
  });

  test('a run that is cut into small steps stores the same as one pass', () => {
    const other = 'bbbbbbbb-1111-4222-8333-444444444444';
    copyFileSync(FILE, join(DIR, `${other}.jsonl`));
    mkdirSync(join(DIR, other, 'subagents'), { recursive: true });
    copyFileSync(
      join(DIR, SID, 'subagents', 'agent-a1b2c3.jsonl'),
      join(DIR, other, 'subagents', 'agent-a1b2c3.jsonl'),
    );
    // On the board, like every session the indexer reads: its pull requests are linked to it.
    store.ensureSession(db, other, { cwd: CWD });
    const run = indexSession(db, other, CWD, { stepBytes: 300, stepMs: 1000, maxLine: 1 << 20 });
    expect(run.steps).toBeGreaterThan(10);
    const strip = (a: ActivityResponse) => ({ ...a, sessionId: '', now: 0, timeline: [] });
    const items = (a: ActivityResponse) => a.timeline.filter((e) => e.kind !== 'item');
    expect(strip(activity(other))).toEqual(strip(activity()));
    expect(items(activity(other))).toEqual(items(activity()));
  });

  test('a line too long to read is skipped, not fatal', () => {
    const big = 'cccccccc-1111-4222-8333-444444444444';
    writeFileSync(
      join(DIR, `${big}.jsonl`),
      jsonl([L.typed(0, 'a'.repeat(5000)), L.typed(1, 'Short prompt')]),
    );
    indexSession(db, big, CWD, { stepBytes: 4096, stepMs: 1000, maxLine: 2048 });
    expect(activity(big).facts?.prompts).toBe(1);
    expect(activity(big).facts?.firstPrompt).toBe('Short prompt');
  });

  test('a transcript that was replaced is read again from the start', () => {
    const replaced = 'dddddddd-1111-4222-8333-444444444444';
    const path = join(DIR, `${replaced}.jsonl`);
    writeFileSync(path, jsonl([L.typed(0, 'First version'), L.typed(1, 'Second prompt')]));
    indexSession(db, replaced, CWD);
    expect(activity(replaced).facts?.prompts).toBe(2);
    writeFileSync(path, jsonl([L.typed(0, 'Rewritten')]));
    indexSession(db, replaced, CWD);
    expect(activity(replaced).facts).toMatchObject({ prompts: 1, firstPrompt: 'Rewritten' });
  });

  test('activity stored by an older parser is read again', () => {
    db.sqlite.query('UPDATE activity SET version = 0 WHERE session_id = ?').run(SID);
    expect(indexStatus(db, SID, CWD).state).toBe('indexing');
    indexSession(db, SID, CWD);
    expect(activity().facts?.prompts).toBe(4);
    expect(activity().commits).toHaveLength(3);
  });
});

describe('pull request counts', () => {
  const PRS = 'aaaaaaaa-1111-4222-8333-555555555555';
  const P = lines({ sessionId: PRS, cwd: CWD });
  const pr = (n: number) => `https://github.com/acme/shop/pull/${n}`;

  test('created, referenced and linked come from one list: activity, timeline and work agree', async () => {
    store.ensureSession(db, PRS, { cwd: CWD });
    writeFileSync(
      join(DIR, `${PRS}.jsonl`),
      jsonl([
        P.typed(0, `Look at ${pr(9)} first`),
        P.tool(1, 'c1', 'Bash', { command: 'gh pr create --title "Add coupons" --body x' }),
        P.result(1, 'c1', pr(8)),
        // Run again: gh prints the pull request that exists already.
        P.tool(2, 'c2', 'Bash', { command: 'gh pr create --title "Add coupons" --body x || true' }),
        P.result(2, 'c2', `a pull request for branch "coupons" already exists:\n${pr(8)}`),
        P.tool(3, 'c3', 'Bash', { command: 'gh pr create --title "Fix tax" --body x' }),
        P.result(3, 'c3', pr(10)),
      ]),
    );
    indexSession(db, PRS, CWD);
    await store.addItem(db, PRS, { kind: 'link', title: 'Related', url: pr(11) });
    const a = activity(PRS);
    expect(a.pullRequestCounts).toEqual({ created: 2, referenced: 2, linked: 4 });
    expect(a.pullRequests.map((p) => [p.number, p.created])).toEqual([
      [8, true],
      [10, true],
      [9, false],
      [11, false],
    ]);
    const timeline = a.timeline.filter((e) => e.kind === 'pr');
    expect(timeline.map((e) => [e.ref, e.text, e.at])).toEqual([
      [pr(8), 'Add coupons', T0 + 60_000],
      [pr(10), 'Fix tax', T0 + 3 * 60_000],
    ]);
    const work = sessionWork(db, PRS);
    expect(work.pullRequestCounts).toEqual(a.pullRequestCounts);
    expect(work.pullRequests.map((p) => p.url).sort()).toEqual(
      a.pullRequests.map((p) => p.url).sort(),
    );
  });
});

describe('the API', () => {
  const hub = new ChangeHub(5);
  afterAll(() => hub.close());

  test('GET /api/sessions/:id/activity answers at once and reads the rest in the background', async () => {
    const sid = 'eeeeeeee-1111-4222-8333-444444444444';
    copyFileSync(FILE, join(DIR, `${sid}.jsonl`));
    store.ensureSession(db, sid, { cwd: CWD });
    let changes = 0;
    const indexer = new Indexer({
      db,
      onChange: () => changes++,
      limits: { stepBytes: 512, stepMs: 1000, maxLine: 1 << 20 },
      pauseMs: 0,
      notifyMs: 0,
    });
    const app = createApp({ db, hub, webRoot: HOME, indexer });
    const first = (await (
      await app.request(`/api/sessions/${sid}/activity`)
    ).json()) as ActivityResponse;
    expect(first.state).toBe('indexing');
    expect(first.progress.bytesRead).toBeGreaterThan(0);
    expect(first.progress.bytesRead).toBeLessThan(first.progress.bytesTotal);
    await indexer.idle();
    const second = (await (
      await app.request(`/api/sessions/${sid}/activity`)
    ).json()) as ActivityResponse;
    expect(second.state).toBe('ready');
    expect(second.facts?.prompts).toBe(4);
    expect(changes).toBeGreaterThan(0);
    indexer.stop();
  });

  test('a transcript with nothing to show is ready, not forever indexing', async () => {
    const quiet = '12121212-1111-4222-8333-444444444444';
    writeFileSync(join(DIR, `${quiet}.jsonl`), jsonl([L.apiRequest(0), L.apiRequest(1)]));
    store.ensureSession(db, quiet, { cwd: CWD });
    const app = createApp({ db, hub, webRoot: HOME });
    const res = (await (
      await app.request(`/api/sessions/${quiet}/activity`)
    ).json()) as ActivityResponse;
    expect(res).toMatchObject({ state: 'ready', facts: null });
  });

  test('an unknown session is a 404; one without a transcript is missing', async () => {
    const app = createApp({ db, hub, webRoot: HOME });
    expect((await app.request('/api/sessions/nope/activity')).status).toBe(404);
    expect((await app.request('/api/sessions/..%2F/activity')).status).toBe(404);
    store.ensureSession(db, 'no-transcript', { cwd: '/elsewhere' });
    const res = (await (
      await app.request('/api/sessions/no-transcript/activity')
    ).json()) as ActivityResponse;
    expect(res).toMatchObject({ state: 'missing', facts: null, timeline: [] });
  });

  test('board cards carry the derived brief; values a person set stay apart', async () => {
    const app = createApp({ db, hub, webRoot: HOME });
    const card = async () => {
      const board = (await (await app.request('/api/sessions')).json()) as BoardResponse;
      return board.sessions.find((s) => s.id === SID)!;
    };
    const before = await card();
    expect(before.prUrl).toBeNull();
    expect(before.activity).toMatchObject({
      prUrl: 'https://github.com/acme/shop/pull/7',
      branch: 'feat/SHOP-42-cart',
      prompts: 4,
      commits: 3,
      files: 2,
    });
    expect(before.activity?.firstPrompt).toStartWith('Fix SHOP-42');
    expect(before.activity?.firstPrompt?.length).toBeLessThanOrEqual(240);
    expect(before.activity?.firstPrompt).not.toContain('\n');
    store.setSession(db, SID, { prUrl: 'https://github.com/acme/shop/pull/99' });
    const after = await card();
    expect(after.prUrl).toBe('https://github.com/acme/shop/pull/99');
    expect(after.activity?.prUrl).toBe('https://github.com/acme/shop/pull/7');
    const unread = (await (await app.request('/api/sessions')).json()) as BoardResponse;
    expect(unread.sessions.find((s) => s.id === 'no-transcript')?.activity).toBeNull();
  });
});

describe('the background indexer', () => {
  test('does nothing without a browser, then reads live and recent sessions while one is connected', async () => {
    const live = 'ffffffff-1111-4222-8333-444444444444';
    const recent = 'abababab-1111-4222-8333-444444444444';
    for (const id of [live, recent]) {
      const L2 = lines({ sessionId: id, cwd: CWD });
      writeFileSync(join(DIR, `${id}.jsonl`), jsonl([L2.typed(0, `Hello from ${id.slice(0, 4)}`)]));
      store.ensureSession(db, id, { cwd: CWD });
    }
    db.sqlite.query("UPDATE sessions SET status = 'busy', host = ? WHERE id = ?").run(HOST, live);
    db.sqlite.query("UPDATE sessions SET status = 'ended' WHERE id = ?").run(recent);
    const indexer = new Indexer({ db, pauseMs: 0, backfillPauseMs: 0, debounceMs: 5 });
    indexer.refreshLive();
    await Bun.sleep(30);
    await indexer.idle();
    expect(activity(live).facts).toBeNull();
    indexer.setClients(1);
    await Bun.sleep(30);
    await indexer.idle();
    expect(activity(live).facts?.firstPrompt).toBe('Hello from ffff');
    expect(activity(recent).facts?.firstPrompt).toBe('Hello from abab');
    const L2 = lines({ sessionId: live, cwd: CWD });
    appendFileSync(join(DIR, `${live}.jsonl`), jsonl([L2.typed(5, 'And again')]));
    indexer.refreshLive();
    await Bun.sleep(30);
    await indexer.idle();
    expect(activity(live).facts?.prompts).toBe(2);
    indexer.setClients(0);
    indexer.stop();
  });
});
