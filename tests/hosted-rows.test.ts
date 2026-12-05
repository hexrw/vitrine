// What the Terminals page's rows carry beyond the daemon's records: the project (from the Claude
// session, a folder's checkout or worktree, or its remote), the Claude session's name, tickets and
// pull request, and an honest time of last activity; the list endpoint answering with them; and
// the watch that tells the pages when a starting session's dialog comes or goes.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});
