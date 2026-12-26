// What the Sessions page's rows carry beyond the daemon's records: the project (from the Claude
// session, a folder's checkout or worktree, or its remote), the Claude session's name, tickets and
// pull request, an honest time of last activity, and whether its Claude session runs elsewhere;
// the list endpoint answering with them; and
// the watch that tells the pages when a starting session's dialog comes or goes.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PARSER_VERSION } from '../src/core/activity.ts';
import { createCarryOn } from '../src/core/after-sleep-store.ts';
import { type Db, newId, open } from '../src/core/db.ts';
import { parsePullRequestUrl } from '../src/core/forge.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { HOST } from '../src/core/paths.ts';
import * as t from '../src/core/schema.ts';
import {
  linkSessionPullRequest,
  linkSessionWorkItem,
  upsertPullRequest,
  upsertWorkItem,
  workItemAddress,
} from '../src/core/work.ts';
import { type BridgeSocket, StartupWatch, TerminalBridge } from '../src/server/terminals.ts';
import type { HostedSession, HostedSessionsResponse } from '../src/shared/types.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-hosted-rows-')));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
const WORK = join(ROOT, 'work');
const SHOP = join(WORK, 'shop');
const WORKTREE = join(WORK, 'shop-worktrees', 'coupon');
const CLONE = join(WORK, 'shop-clone');
const LOOSE = join(WORK, 'notes');
const REMOTE = '[remote "origin"]\n\turl = git@github.com:example/shop.git\n';

let db: Db;
let shopId = '';
let catalogId = '';

beforeAll(() => {
  db = open();
  // The shop's checkout, a linked worktree of it, a second clone of the same repository and a
  // folder outside git.
  mkdirSync(join(SHOP, '.git', 'worktrees', 'coupon'), { recursive: true });
  writeFileSync(join(SHOP, '.git', 'config'), REMOTE);
  writeFileSync(join(SHOP, '.git', 'worktrees', 'coupon', 'commondir'), '../..\n');
  mkdirSync(WORKTREE, { recursive: true });
  writeFileSync(join(WORKTREE, '.git'), `gitdir: ${join(SHOP, '.git', 'worktrees', 'coupon')}\n`);
  mkdirSync(join(CLONE, '.git'), { recursive: true });
  writeFileSync(join(CLONE, '.git', 'config'), REMOTE);
  mkdirSync(LOOSE, { recursive: true });

  const now = Date.now();
  shopId = newId();
  catalogId = newId();
  db.insert(t.projects)
    .values([
      {
        id: shopId,
        name: 'shop',
        forge: 'github',
        forgeHost: 'github.com',
        repoPath: 'example/shop',
        createdAt: now,
        updatedAt: now,
      },
      { id: catalogId, name: 'catalog', createdAt: now, updatedAt: now },
    ])
    .run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: SHOP, projectId: shopId, worktree: false, createdAt: now })
    .run();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

const record = (
  cwd: string,
  over: Partial<HostedSession> = {},
  claudeSessionId: string | null = null,
): HostedSession => ({
  ...toHosted(
    createHosted(db, { cwd, claudeSessionId, state: 'sleeping', origin: 'new', title: null }),
  ),
  ...over,
});

const board = (id: string, fields: Partial<typeof t.sessions.$inferInsert> = {}) =>
  db
    .insert(t.sessions)
    .values({ id, cwd: SHOP, status: 'ended', host: HOST, ...fields })
    .run();

/** What the board read of a Claude session's transcript: its last entry at `endedAt`. */
const transcript = (sessionId: string, endedAt: number) =>
  db.insert(t.activity).values({ sessionId, version: PARSER_VERSION, endedAt }).run();

describe('the project', () => {
  test("is the Claude session's, as the board placed it", () => {
    board('claude-catalog', { projectId: catalogId });
    const [row] = withBoardFacts(db, [record(SHOP, {}, 'claude-catalog')]);
    expect(row?.project).toEqual({
      id: catalogId,
      name: 'catalog',
      forge: null,
      forgeHost: null,
      repoPath: null,
    });
  });

  test('else the one whose checkout or worktree holds the folder, else by its remote', () => {
    const rows = withBoardFacts(db, [
      record(join(SHOP, 'src')),
      record(WORKTREE),
      record(CLONE),
      record(LOOSE),
      record(SHOP, {}, 'claude-not-on-the-board'),
    ]);
    expect(rows.map((r) => r.project?.name ?? null)).toEqual([
      'shop',
      'shop',
      'shop',
      null,
      'shop',
    ]);
    // Nothing was made for the loose folder.
    expect(db.select().from(t.projects).all()).toHaveLength(2);
  });
});

describe('the Claude session', () => {
  test('gives its name, its tickets (each once, its own first) and its pull request', () => {
    board('claude-coupon', { name: 'Fix coupon rounding', ticket: 'SHOP-12', projectId: shopId });
    const own = workItemAddress(db, 'SHOP-12', null);
    const other = workItemAddress(db, 'SHOP-30', null);
    if (!own || !other) throw new Error('not ticket keys');
    linkSessionWorkItem(db, 'claude-coupon', upsertWorkItem(db, own).id, 'session', true);
    linkSessionWorkItem(db, 'claude-coupon', upsertWorkItem(db, other).id, 'transcript');
    const address = parsePullRequestUrl('https://github.com/example/shop/pull/42');
    if (!address) throw new Error('not a pull request');
    const pr = upsertPullRequest(db, address, 'Round coupons half up');
    linkSessionPullRequest(db, 'claude-coupon', pr.id, 'session', { created: true });

    const [row] = withBoardFacts(db, [
      record(WORKTREE, { title: 'ABC-7 rounding' }, 'claude-coupon'),
    ]);
    expect(row?.claudeTitle).toBe('Fix coupon rounding');
    // SHOP-30 is only mentioned: the card shows the session's own ticket.
    expect(row?.tickets).toEqual(['SHOP-12', 'ABC-7']);
    expect(row?.pullRequest).toMatchObject({ number: 42, title: 'Round coupons half up' });
    expect(row?.pullRequest && 'link' in row.pullRequest).toBe(false);
  });

  test('gives the start of its first prompt while it has no name, on one line', () => {
    const firstPrompt = `Fix the coupon\ntotal ${'in the cart '.repeat(40)}`;
    for (const [id, name] of [
      ['claude-unnamed', null],
      ['claude-named', 'Coupon total'],
    ] as const) {
      board(id, { name });
      db.insert(t.activity).values({ sessionId: id, version: 1, firstPrompt }).run();
    }
    const [unnamed, named, none] = withBoardFacts(db, [
      record(SHOP, {}, 'claude-unnamed'),
      record(SHOP, {}, 'claude-named'),
      record(SHOP),
    ]);
    expect(unnamed?.firstPrompt?.startsWith('Fix the coupon total in the cart')).toBe(true);
    expect(unnamed?.firstPrompt?.length).toBeLessThanOrEqual(120);
    expect(named?.firstPrompt).toBeNull();
    expect(none?.firstPrompt).toBeNull();
  });

  test('a record without one has its folder and title for tickets, and nothing else', () => {
    const [row] = withBoardFacts(db, [record(join(WORK, 'worktrees', 'prj-813'))]);
    expect(row?.claudeTitle).toBeNull();
    expect(row?.tickets).toEqual(['PRJ-813']);
    expect(row?.pullRequest).toBeNull();
  });
});

describe('the time of last activity', () => {
  test("is Claude's last report, its process starting or ending, or a prompt sent", () => {
    board('claude-active', { updatedAt: 5_000, statusAt: 4_000 });
    const [reported, started, prompted] = withBoardFacts(db, [
      record(SHOP, { createdAt: 1, startedAt: 2_000, exitedAt: 3_000 }, 'claude-active'),
      record(SHOP, { createdAt: 1, startedAt: 9_000 }, 'claude-active'),
      record(SHOP, { createdAt: 1, promptedAt: 12_000 }, 'claude-active'),
    ]);
    expect(reported?.activeAt).toBe(5_000);
    expect(started?.activeAt).toBe(9_000);
    expect(prompted?.activeAt).toBe(12_000);
  });

  test('is not a viewer opening it, a rename or a resize; its creation when nothing else is known', () => {
    const [row] = withBoardFacts(db, [
      record(LOOSE, { createdAt: 7, updatedAt: 99_000, lastAttachedAt: 98_000 }),
    ]);
    expect(row?.activeAt).toBe(7);
  });

  test("Claude's status time counts only for the run on screen", () => {
    board('claude-status', { updatedAt: 1_000, statusAt: 6_000 });
    const [running, stopped, starting] = withBoardFacts(db, [
      record(SHOP, { state: 'running', status: 'idle', startedAt: 500 }, 'claude-status'),
      record(SHOP, { state: 'exited', exitedAt: 800 }, 'claude-status'),
      record(SHOP, { state: 'running', status: null, startedAt: 500 }, 'claude-status'),
    ]);
    expect([running?.statusAt, running?.activeAt]).toEqual([6_000, 6_000]);
    expect([stopped?.statusAt, stopped?.activeAt]).toEqual([null, 1_000]);
    expect([starting?.statusAt, starting?.activeAt]).toEqual([null, 1_000]);
  });

  test("is the transcript's last entry once the board read it, not Claude Code reopening the session", () => {
    // Another tool reopened the session at 50 s; its transcript last moved at 20 s.
    board('claude-reopened', { updatedAt: 50_000 });
    transcript('claude-reopened', 20_000);
    const [sleeping, running] = withBoardFacts(db, [
      record(SHOP, { origin: 'herdr', createdAt: 60_000 }, 'claude-reopened'),
      record(SHOP, { state: 'running', status: 'idle', startedAt: 30_000 }, 'claude-reopened'),
    ]);
    expect(sleeping?.activeAt).toBe(20_000);
    // While it runs here, Claude Code's own reports count again.
    expect(running?.activeAt).toBe(50_000);
  });

  test('a stop or an exit counts; the daemon putting a session to sleep does not', () => {
    const [slept, stopped] = withBoardFacts(db, [
      record(LOOSE, { createdAt: 1, startedAt: 2_000, exitedAt: 9_000 }),
      record(LOOSE, { state: 'exited', createdAt: 1, startedAt: 2_000, exitedAt: 9_000 }),
    ]);
    expect(slept?.activeAt).toBe(2_000);
    expect(stopped?.activeAt).toBe(9_000);
  });
});

describe('running elsewhere', () => {
  const liveFile = join(ROOT, 'claude', 'sessions', `${process.pid}.json`);

  test("a record that does not run here, whose Claude session's process runs, says so", () => {
    // Claude Code's live file for a process that runs (this one): the session is open elsewhere.
    mkdirSync(join(ROOT, 'claude', 'sessions'), { recursive: true });
    writeFileSync(
      liveFile,
      JSON.stringify({
        pid: process.pid,
        sessionId: 'claude-elsewhere',
        cwd: SHOP,
        status: 'idle',
      }),
    );
    try {
      board('claude-elsewhere', { updatedAt: 70_000 });
      transcript('claude-elsewhere', 40_000);
      const [sleeping, exited, running, other] = withBoardFacts(db, [
        record(SHOP, { origin: 'herdr' }, 'claude-elsewhere'),
        record(SHOP, { state: 'exited' }, 'claude-elsewhere'),
        record(SHOP, { state: 'running', status: 'idle' }, 'claude-elsewhere'),
        record(SHOP, {}, 'claude-not-live'),
      ]);
      expect(sleeping?.liveElsewhere).toBe(true);
      expect(exited?.liveElsewhere).toBe(true);
      expect(running?.liveElsewhere).toBe(false);
      expect(other?.liveElsewhere).toBe(false);
      // It runs: Claude Code's reports count, past the transcript.
      expect(sleeping?.activeAt).toBe(70_000);
    } finally {
      rmSync(liveFile, { force: true });
    }
  });

  test('the live files are read only when a record that does not run here has a Claude session', () => {
    let reads = 0;
    const live = () => {
      reads++;
      return new Map<string, unknown>([['claude-elsewhere', {}]]);
    };
    withBoardFacts(
      db,
      [record(SHOP, { state: 'running' }, 'claude-elsewhere'), record(LOOSE)],
      0,
      live,
    );
    expect(reads).toBe(0);
    const [row] = withBoardFacts(db, [record(SHOP, {}, 'claude-elsewhere')], 0, live);
    expect(reads).toBe(1);
    expect(row?.liveElsewhere).toBe(true);
  });
});

describe('the context', () => {
  /** A Claude session's transcript as the indexer found it: these lines, in its own file. */
  const transcriptFile = (sessionId: string, lines: unknown[]) => {
    const path = join(ROOT, `${sessionId}.jsonl`);
    writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
    db.insert(t.transcripts).values({ path, sessionId }).run();
    return path;
  };
  const reply = (tokens: number) => ({
    type: 'assistant',
    isSidechain: false,
    message: {
      model: 'claude-opus-5-5',
      role: 'assistant',
      content: [{ type: 'text', text: 'done' }],
      usage: {
        input_tokens: 4,
        cache_creation_input_tokens: 1000,
        cache_read_input_tokens: tokens - 1004,
        output_tokens: 5,
      },
    },
    timestamp: '2026-12-10T10:00:00.000Z',
  });

  test("is its transcript's newest reply in the window its reminders count in; unknown is null", async () => {
    const path = transcriptFile('claude-big', [reply(120_000), reply(571_204)]);
    const { sessionWindow } = await import('../src/core/compact.ts');
    const [big, none] = withBoardFacts(db, [
      record(SHOP, { state: 'running' }, 'claude-big'),
      record(SHOP, {}, 'claude-no-transcript'),
    ]);
    expect(big?.context).toEqual({
      tokens: 571_204,
      window: sessionWindow('claude-big', 'claude-opus-5-5', SHOP).window,
      at: expect.any(Number),
    });
    expect(none?.context).toBeNull();

    // A compaction after it: its result. Read again because the file changed.
    writeFileSync(
      path,
      `${JSON.stringify({ type: 'system', subtype: 'compact_boundary', isSidechain: false, compactMetadata: { trigger: 'manual', preTokens: 571_204, postTokens: 38_000 }, timestamp: '2026-12-10T10:05:00.000Z' })}\n`,
      { flag: 'a' },
    );
    const [after] = withBoardFacts(db, [record(SHOP, {}, 'claude-big')]);
    expect(after?.context?.tokens).toBe(38_000);
  });
});

describe('a carry-on held after the Mac slept', () => {
  test('rides on its row, the newest when several; none for one without', () => {
    const held = record(SHOP);
    const other = record(SHOP);
    const stop = (stopKey: string, stopAt: number) =>
      createCarryOn(
        db,
        {
          hostedId: held.id,
          sessionId: null,
          state: 'held',
          why: 'cache-gone',
          payload: {
            stopKey,
            stopAt,
            apiError: 'computer_slept',
            tokens: 412_000,
            coldUsd: 3.3,
            model: null,
          },
        },
        stopAt,
      );
    stop('stop-1', 1_000);
    const newest = stop('stop-2', 2_000);
    const [row, none] = withBoardFacts(db, [held, other]);
    expect(row?.carryOn).toMatchObject({
      id: newest?.id,
      state: 'held',
      why: 'cache-gone',
      stoppedAt: 2_000,
    });
    expect(none?.carryOn).toBeNull();
  });
});

describe('the list endpoint', () => {
  test('answers every record with what the board knows, also without the daemon', async () => {
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      socket: join(ROOT, 'no-daemon.sock'),
      token: () => 'terminal-token',
      boardToken: () => undefined,
    });
    const server = Bun.serve<BridgeSocket>({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 404 }),
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions`, {
        headers: { 'X-Vitrine-Token': 'terminal-token' },
      });
      const body = (await res.json()) as HostedSessionsResponse;
      expect(body.daemon).toBe(false);
      const coupon = body.sessions.find((s) => s.claudeSessionId === 'claude-coupon');
      expect(coupon).toMatchObject({
        project: { id: shopId, name: 'shop' },
        claudeTitle: 'Fix coupon rounding',
        // As stored: the title above was given to that test's copy only.
        tickets: ['SHOP-12'],
        pullRequest: { number: 42 },
      });
      expect(body.sessions.every((s) => typeof s.activeAt === 'number')).toBe(true);
    } finally {
      bridge.close();
      server.stop(true);
    }
  });
});

describe('the startup watch', () => {
  const starting = (dialog: 'trust' | null): HostedSession => ({
    ...record(LOOSE, { state: 'running', status: null }),
    id: 'starting',
    dialog,
  });

  test('tells the pages when a dialog it read comes or goes, and reads only while one starts', async () => {
    let answer: HostedSession[] = [starting(null)];
    let reads = 0;
    const told: number[] = [];
    const hub = { clients: 1, notify: () => told.push(reads) };
    const watch = new StartupWatch(
      async () => {
        reads++;
        return answer;
      },
      hub,
      20,
    );
    try {
      // The page's own read: it knows what it got.
      watch.saw(answer, false);
      await Bun.sleep(70);
      expect(told).toEqual([]);
      expect(reads).toBeGreaterThan(0);

      answer = [starting('trust')];
      await Bun.sleep(70);
      expect(told).toHaveLength(1);

      // A page read it first: no need to tell again.
      answer = [starting(null)];
      watch.saw(answer, false);
      await Bun.sleep(70);
      expect(told).toHaveLength(1);

      // Nobody listening: nothing is read.
      hub.clients = 0;
      const before = reads;
      await Bun.sleep(70);
      expect(reads).toBe(before);

      // Claude has a status: nothing starts any more, and the reading stops.
      hub.clients = 1;
      answer = [{ ...starting(null), status: 'idle' }];
      await Bun.sleep(70);
      const stopped = reads;
      await Bun.sleep(70);
      expect(reads).toBe(stopped);
    } finally {
      watch.stop();
    }
  });

  test('a login shell that waits, and a new line from it, are news too', async () => {
    const shell = (line: string): HostedSession => ({
      ...starting(null),
      dialog: 'shell',
      dialogText: line,
    });
    let answer: HostedSession[] = [starting(null)];
    const told: string[] = [];
    const hub = { clients: 1, notify: () => told.push(answer[0]?.dialogText ?? '') };
    const watch = new StartupWatch(async () => answer, hub, 20);
    try {
      watch.saw(answer, false);
      answer = [shell('Update? [Y/n]')];
      await Bun.sleep(70);
      answer = [shell('Update? [Y/n] y')];
      await Bun.sleep(70);
      expect(told).toEqual(['Update? [Y/n]', 'Update? [Y/n] y']);
    } finally {
      watch.stop();
    }
  });
});
