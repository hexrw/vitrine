// The worktrees' routes (src/server/worktree-routes.ts) on a git that is played: what they answer,
// and who is refused what. docs/worktrees.md.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../src/core/db.ts';
import type { MergedAsker, MergedSaid } from '../src/core/worktree-forge.ts';
import type { GitAnswer } from '../src/core/worktree-git.ts';
import { changingFile, overlapsNow, overlapsWith } from '../src/core/worktree-overlaps.ts';
import { WorktreeSizes } from '../src/core/worktree-size.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import {
  NO_SESSION_ASKS_MERGED,
  NO_SESSION_WORKTREES,
  sessionRefusal,
} from '../src/server/owner-table.ts';
import { OverlapWatch } from '../src/server/worktree-watch.ts';
import type { WorktreesResponse } from '../src/shared/types.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
import { B, fakeShop, said } from './worktrees-fake.ts';

const fake = fakeShop();
const { cart, pay, shop, BASE, played } = fake;
const TOKEN = 'a'.repeat(64);
const CHANGES = [
  ['POST', '/api/worktrees/remove'],
  ['POST', '/api/worktrees/undo'],
  ['PUT', '/api/worktrees/setup'],
] as const;
const READS = ['/api/worktrees', '/api/worktrees/size', '/api/worktrees/overlaps'];
const MERGED = '/api/worktrees/merged';
let db: Db;
let did: string[];
let asked: number;
beforeEach(() => {
  db = fake.store();
  did = [];
  asked = 0;
});
afterAll(fake.clean);

const merged: MergedAsker = async (_, branches) => {
  asked++;
  const pull = { number: 12, url: 'https://github.com/acme/shop/pull/12' };
  const yes: MergedSaid = { merged: 'yes', pull, note: null };
  return new Map(branches.map(({ branch }) => [branch, yes]));
};

function appOf(answers: Record<string, GitAnswer> = {}) {
  return createApp({
    db,
    hub: new ChangeHub(),
    findSession: async () => null,
    skillToken: () => TOKEN,
    worktrees: {
      git: {
        git: played({ ...BASE, ...answers }).git,
        merged,
        act: async (_, args) => {
          did.push(args.join(' '));
          return said();
        },
        sizes: new WorktreeSizes(async (path) => ({
          code: 0,
          signal: null,
          out: `8\t${path}/node_modules\n10\t${path}\n`,
          err: '',
          stdout: Buffer.alloc(0),
          timedOut: false,
          failed: null,
        })),
      },
    },
  });
}
function call(answers: Record<string, GitAnswer> = {}) {
  const app = appOf(answers);
  return async (
    method: string,
    path: string,
    {
      body,
      headers = {},
      peer = '127.0.0.1',
    }: { body?: unknown; headers?: Record<string, string>; peer?: string } = {},
  ) => {
    const res = await app.request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { requestIP: () => ({ address: peer, family: 'IPv4', port: 1 }) },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
}
const PAGE = { 'Sec-Fetch-Site': 'same-origin' };
const OWNER = { ...PAGE, 'X-Vitrine-Token': TOKEN };
const shown = async (ask: ReturnType<typeof call>, path = '/api/worktrees?project=p1') => {
  const got = await ask('GET', path, { headers: PAGE });
  const { checkouts } = got.body as unknown as WorktreesResponse;
  const tree = checkouts[0]?.trees.find((x) => x.path === cart);
  if (!tree) throw new Error('no cart');
  return tree;
};

describe('reads', () => {
  test('a project’s worktrees; every project’s; none of a project not known', async () => {
    const ask = call();
    expect((await shown(ask)).verdict).toBe('safe');
    expect((await shown(ask, '/api/worktrees')).name).toBe('cart');
    expect((await ask('GET', '/api/worktrees?project=p2')).body.checkouts).toEqual([]);
    expect((await ask('GET', '/api/worktrees?project=../x')).status).toBe(404);
  });

  test('the forge is asked when the owner’s page says so, and by no read', async () => {
    const ask = call({ [`shop/.claude/worktrees/cart: rev-list --count ${B}`]: said('3\n') });
    const merged = async (init: Parameters<typeof ask>[2]) => {
      const { status, body } = await ask('POST', MERGED, init);
      const { checkouts = [] } = body as unknown as Partial<WorktreesResponse>;
      return [status, checkouts[0]?.trees.find((x) => x.path === cart)?.why];
    };
    for (const path of ['/api/worktrees', '/api/worktrees?merged=ask', '/api/worktrees?project=p1'])
      expect((await shown(ask, path)).verdict).toBe('unknown');
    // Without the token, and for no project of that name.
    expect((await merged({ headers: PAGE, body: {} }))[0]).toBe(403);
    expect((await merged({ headers: OWNER, body: { project: '../x' } }))[0]).toBe(404);
    expect((await merged({ headers: OWNER, body: { project: 7 } }))[0]).toBe(400);
    expect(asked).toBe(0);
    for (const body of [{ project: 'p1' }, { project: null }, {}])
      expect(await merged({ headers: OWNER, body })).toEqual([200, 'Merged with #12']);
    expect(asked).toBe(3);
  });

  test('a paired device has the forge asked too; a session and a linked computer do not', async () => {
    const phone = (path: string, body: unknown) =>
      deviceRequest(path, { method: 'POST', body, headers: { 'X-Vitrine-Token': TOKEN } });
    const app = appOf();
    expect((await app.fetch(phone(MERGED, { project: 'p1' }), LOOPBACK)).status).toBe(200);
    expect(macOnlyRoute('POST', MERGED)).toBe(false);
    expect(sessionRefusal('POST', MERGED)).toBe(NO_SESSION_ASKS_MERGED);
    for (const level of ['look', 'work', 'host'] as const)
      expect(relayMay(level, 'POST', MERGED)).toBe(false);
  });

  test('the size of a worktree of the project, and of no other folder', async () => {
    const ask = call();
    const size = (path: string) =>
      ask('GET', `/api/worktrees/size?project=p1&path=${encodeURIComponent(path)}`);
    expect((await size(cart)).body).toMatchObject({
      bytes: 10240,
      builtBytes: 8192,
      built: ['node_modules'],
    });
    for (const path of ['/etc', shop, join(cart, 'src')])
      expect((await size(path)).status).toBe(404);
  });
});

describe('the owner’s changes', () => {
  test('remove, then undo offers it again; the setup command is kept', async () => {
    const ask = call();
    const { mark } = await shown(ask);
    const gone = await ask('POST', '/api/worktrees/remove', {
      headers: OWNER,
      body: { project: 'p1', path: cart, mark },
    });
    expect(gone).toMatchObject({ status: 200, body: { freed: 10240, branchDeleted: false } });
    expect(did).toEqual([`worktree remove -- ${cart}`]);
    const list = (await ask('GET', '/api/worktrees?project=p1')).body;
    expect(list.removed).toMatchObject([{ name: 'cart', branch: 'worktree-cart' }]);
    expect(JSON.stringify(list.removed)).not.toContain('checkout');
    expect(list.setup).toBeNull();
    const undo = await ask('POST', '/api/worktrees/undo', { headers: OWNER, body: { id: 'nope' } });
    expect(undo).toMatchObject({ status: 404, body: { error: expect.stringContaining('undone') } });
    const setup = { project: 'p1', command: 'npm ci' };
    expect(
      (await ask('PUT', '/api/worktrees/setup', { headers: OWNER, body: setup })).body,
    ).toEqual({
      setup: 'npm ci',
    });
  });

  test('a request that says too little, or names an unknown loss', async () => {
    const ask = call();
    const full = { project: 'p1', path: cart, mark: 'x' };
    for (const body of [
      {},
      { ...full, project: '../x' },
      { ...full, path: 'cart' },
      { ...full, mark: undefined },
      { ...full, giveUp: ['everything'] },
      { ...full, deleteBranch: 'yes' },
    ]) {
      const got = await ask('POST', '/api/worktrees/remove', { headers: OWNER, body });
      expect(got.status).toBe(400);
    }
    const setup = await ask('PUT', '/api/worktrees/setup', {
      headers: OWNER,
      body: { project: 'p1' },
    });
    expect(setup.status).toBe(400);
    expect(did).toEqual([]);
  });
});

describe('refused', () => {
  test('a session: removing, making again and the setup command', () => {
    for (const [method, path] of CHANGES) {
      expect(sessionRefusal(method, path)).toBe(NO_SESSION_WORKTREES);
    }
    for (const path of READS) expect(sessionRefusal('GET', path)).toBeNull();
  });

  test('a paired device: the same, and it may read', () => {
    for (const [method, path] of CHANGES) expect(macOnlyRoute(method, path)).toBe(true);
    for (const path of READS) expect(macOnlyRoute('GET', path)).toBe(false);
  });

  test('a linked computer: all of it, at every level', () => {
    for (const level of ['look', 'work', 'host'] as const) {
      for (const [method, path] of CHANGES) expect(relayMay(level, method, path)).toBe(false);
      for (const path of READS) expect(relayMay(level, 'GET', path)).toBe(false);
    }
  });

  test('no token, a wrong one, another site, another machine', async () => {
    const ask = call();
    const { mark } = await shown(ask);
    const body = { project: 'p1', path: cart, mark };
    const tries = [
      { body, headers: PAGE },
      { body, headers: { ...PAGE, 'X-Vitrine-Token': 'b'.repeat(64) } },
      { body, headers: { ...OWNER, 'Sec-Fetch-Site': 'cross-site' } },
      { body, headers: OWNER, peer: '192.168.1.20' },
    ];
    for (const with_ of tries) {
      expect((await ask('POST', '/api/worktrees/remove', with_)).status).toBe(403);
    }
    expect(did).toEqual([]);
  });
});

describe('the watch', () => {
  const files = {
    ...BASE,
    'shop/.claude/worktrees/cart: status': said('? src/a.ts\0'),
    'elsewhere/pay: status': said('? src/a.ts\0'),
  };

  test('tells the pages when who changes what changed, and keeps the hook’s file', async () => {
    let told = 0;
    const watch = new OverlapWatch(db, () => told++, played(files).git);
    await watch.look();
    expect(told).toBe(0);
    expect(existsSync(changingFile())).toBe(false);
    fake.session(db, 's1', cart, 'busy');
    fake.session(db, 's2', pay, 'idle');
    await watch.look();
    await watch.look();
    expect(told).toBe(1);
    expect(existsSync(changingFile())).toBe(true);
    expect(overlapsWith('s1')).toEqual([
      { session: { id: 's2', title: 'Session s2' }, files: ['src/a.ts'], count: 1 },
    ]);
    expect(overlapsWith('s3')).toBeNull();
    db.sqlite.exec(`UPDATE sessions SET status = 'ended'`);
    await watch.look();
    expect(told).toBe(2);
    expect(overlapsNow()?.sessions).toEqual({});
  });
});
