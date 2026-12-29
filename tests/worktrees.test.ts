// The worktrees of a project (src/core/worktrees.ts and what it reads with, docs/worktrees.md): the
// logic, over a git that is played. tests/worktrees-git.test.ts has it with real repositories.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { mergedByForge, readPulls } from '../src/core/worktree-forge.ts';
import { type GitReader, readWorktreeList } from '../src/core/worktree-git.ts';
import {
  forgetRemoved,
  noteRemoved,
  removedTrees,
  setSetup,
  setupOf,
  UNDO_MS,
} from '../src/core/worktree-setup.ts';
import { readSizes, WorktreeSizes } from '../src/core/worktree-size.ts';
import { listProjectWorktrees, onlyHere, type WorktreeDeps } from '../src/core/worktrees.ts';
import { A, B, C, fakeShop, NOW, said } from './worktrees-fake.ts';

const fake = fakeShop();
const { root, shop, cart, LIST, BASE, played } = fake;
let db: Db;

const deps = (git: GitReader, more: Partial<WorktreeDeps> = {}): WorktreeDeps => ({
  git,
  now: () => NOW,
  heavy: () => [],
  merged: null,
  ...more,
});
const session = (id: string, cwd: string, status: string) => fake.session(db, id, cwd, status);

beforeEach(() => {
  db = fake.store();
});
afterAll(fake.clean);

const tree = async (git: GitReader, name: string, more: Partial<WorktreeDeps> = {}) => {
  const [checkout] = await listProjectWorktrees(db, deps(git, more));
  const found = checkout?.trees.find((x) => x.name === name);
  if (!found) throw new Error(`no ${name}: ${JSON.stringify(checkout)}`);
  return found;
};

test('git worktree list: the lock’s reason, a detached one, one whose folder is gone', () => {
  expect(readWorktreeList(LIST).map((x) => [x.branch, x.head, x.locked, x.prunable])).toEqual([
    ['main', A, null, false],
    ['worktree-cart', B, null, false],
    [null, C, 'on a USB drive', false],
    [null, C, null, true],
  ]);
  expect(readWorktreeList('')).toEqual([]);
});

describe('the list', () => {
  test('the main checkout first, and a word for each other', async () => {
    const { git } = played(BASE);
    const [checkout] = await listProjectWorktrees(db, deps(git));
    expect(checkout).toMatchObject({ project: { id: 'p1' }, base: 'origin/main', problem: null });
    expect(checkout?.trees.map((x) => [x.name, x.main, x.verdict, x.why])).toEqual([
      ['shop', true, null, 'The project’s own checkout'],
      ['cart', false, 'safe', 'All its commits are on origin/main'],
      ['pay', false, 'in-use', 'git keeps it locked: on a USB drive'],
    ]);
    expect((await tree(git, 'cart')).behind).toBe(4);
  });

  test('a checkout without a worktree starts no git at all', async () => {
    const bare = join(root, 'plain');
    mkdirSync(join(bare, '.git'), { recursive: true });
    db.update(t.projectRoots).set({ path: bare }).run();
    const { git, asked } = played(BASE);
    expect(await listProjectWorktrees(db, deps(git))).toEqual([]);
    expect(asked).toEqual([]);
  });

  test('only commands that read, and none that fetches', async () => {
    const { git, asked } = played(BASE);
    await listProjectWorktrees(db, deps(git));
    const verbs = new Set(asked.map((x) => x.split(': ')[1]?.split(' ')[0]));
    expect([...verbs].sort()).toEqual([
      'for-each-ref',
      'ls-files',
      'rev-list',
      'stash',
      'status',
      'worktree',
    ]);
    expect(
      asked.filter((x) => x.includes(': worktree')).every((x) => x.includes('worktree list')),
    ).toBe(true);
  });

  test('git failing in one of them is unknown there, and said when it fails for all', async () => {
    const one = played({ ...BASE, 'shop/.claude/worktrees/cart: status': said('', 128) });
    expect(await tree(one.git, 'cart')).toMatchObject({ verdict: 'unknown', changed: null });
    const all = played({ 'shop: worktree list': said('', 128) });
    expect((await listProjectWorktrees(db, deps(all.git)))[0]).toMatchObject({
      trees: [],
      problem: 'fatal: no',
    });
  });

  test('changed files, commits and stashes by name', async () => {
    const { git } = played({
      ...BASE,
      'shop/.claude/worktrees/cart: status': said(
        `1 .M N... 100644 100644 100644 ${A} ${A} src/a b.ts\0? notes.txt\0`,
      ),
      [`shop/.claude/worktrees/cart: rev-list --count ${B}`]: said('2\n'),
      'shop/.claude/worktrees/cart: log': said(`${B}\x1fAdd a filter\n${C}\x1fFix the cart\n`),
      'shop: stash': said('WIP on worktree-cart: 123 x\nOn main: y\n'),
    });
    const got = await tree(git, 'cart');
    expect(got.files).toEqual([
      { status: ' M', path: 'src/a b.ts' },
      { status: '??', path: 'notes.txt' },
    ]);
    expect(got.commits.map((c) => c.subject)).toEqual(['Add a filter', 'Fix the cart']);
    expect(got).toMatchObject({ stashes: 1, verdict: 'work', losses: ['commits', 'files'] });
  });

  test('its mark changes with what is in it', async () => {
    const plain = (await tree(played(BASE).git, 'cart')).mark;
    expect((await tree(played(BASE).git, 'cart')).mark).toBe(plain);
    const changed = played({ ...BASE, 'shop/.claude/worktrees/cart: status': said('? a\0') });
    expect((await tree(changed.git, 'cart')).mark).not.toBe(plain);
  });
});

describe('who is in it', () => {
  test('a session that runs there holds it, its last work is told', async () => {
    session('s1', join(cart, 'web'), 'busy');
    session('s2', shop, 'busy');
    const got = await tree(played(BASE).git, 'cart');
    expect(got).toMatchObject({ verdict: 'in-use', sessionCount: 1, usedAt: NOW - 5000 });
    expect(got.sessions).toEqual([
      { id: 's1', title: 'Session s1', state: 'running', lastAt: NOW - 5000 },
    ]);
    // The main checkout holds the folder of this worktree, and not its sessions.
    expect((await tree(played(BASE).git, 'shop')).sessions.map((s) => s.id)).toEqual(['s2']);
  });

  test('one that sleeps holds it, one that was archived or ended does not', async () => {
    session('s1', cart, 'ended');
    const hosted = (id: string, claudeSessionId: string | null, archivedAt: number | null) =>
      db
        .insert(t.hostedSessions)
        .values({
          id,
          claudeSessionId,
          cwd: cart,
          state: 'sleeping',
          origin: 'new',
          title: 'Cart',
          createdAt: 1,
          updatedAt: 1,
          archivedAt,
        })
        .run();
    expect((await tree(played(BASE).git, 'cart')).verdict).toBe('safe');
    hosted('h1', 's1', 5);
    expect((await tree(played(BASE).git, 'cart')).sessions[0]?.state).toBe('archived');
    hosted('h2', null, null);
    const got = await tree(played(BASE).git, 'cart');
    expect(got.verdict).toBe('in-use');
    expect(got.sessions.map((s) => [s.id, s.state])).toEqual([
      ['h2', 'resting'],
      ['s1', 'archived'],
    ]);
  });

  test('a dev server of the slot’s holder', async () => {
    const heavy = () => [{ cwd: join(cart, 'web'), phrase: 'a dev server' }];
    expect((await tree(played(BASE).git, 'cart', { heavy })).why).toBe('A dev server runs here');
  });

  test('one git touched minutes ago with no session known is somebody’s', async () => {
    const got = await tree(played(BASE).git, 'cart', { now: () => NOW - 86_400_000 + 60_000 });
    expect(got.verdict).toBe('in-use');
  });
});

describe('merged', () => {
  const ahead = {
    ...BASE,
    [`shop/.claude/worktrees/cart: rev-list --count ${B}`]: said('3\n'),
  };
  const forge = (answer: { code: number | null; out: string; err: string }, tool = '/bin/gh') => {
    const asked: string[][] = [];
    const merged = mergedByForge({
      which: () => tool || null,
      run: async (argv) => {
        asked.push(argv);
        return answer;
      },
      now: () => NOW,
    });
    return { asked, merged };
  };
  const pulls = (head: string) =>
    said(
      JSON.stringify([
        { number: 12, url: 'https://github.com/acme/shop/pull/12', headRefOid: head },
      ]),
    );

  test('without the forge, commits of its own are unknown', async () => {
    expect(await tree(played(ahead).git, 'cart')).toMatchObject({
      verdict: 'unknown',
      merged: 'unknown',
      why: 'Merged or not is unknown: 3 commits not on origin/main',
    });
  });

  test('without a remote nothing can have squashed them: they are work', async () => {
    db.update(t.projects).set({ repoPath: null, forge: null }).run();
    expect((await tree(played(ahead).git, 'cart')).verdict).toBe('work');
  });

  test('the forge’s pull request with this very commit: safe, and asked once', async () => {
    const { asked, merged } = forge(pulls(B));
    const { git } = played(ahead);
    expect(await tree(git, 'cart', { merged })).toMatchObject({
      verdict: 'safe',
      why: 'Merged with #12',
      pull: { number: 12 },
    });
    await tree(git, 'cart', { merged });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('--repo=acme/shop');
    expect(asked[0]).toContain('--head=worktree-cart');
  });

  test('merged with an earlier commit: the later ones are work', async () => {
    const { git } = played({ ...ahead, 'shop: merge-base': said('', 1) });
    expect((await tree(git, 'cart', { merged: forge(pulls(A)).merged })).verdict).toBe('work');
  });

  test('merged with a commit that is not here: not known', async () => {
    const { git } = played({ ...ahead, 'shop: merge-base': said('', 128) });
    const got = await tree(git, 'cart', { merged: forge(pulls(A)).merged });
    expect(got.verdict).toBe('unknown');
    expect(got.why).toContain('#12 was merged with another last commit');
  });

  test('no tool, no login, another forge: unknown with the reason', async () => {
    const { git } = played(ahead);
    const why = async (merged: WorktreeDeps['merged']) => (await tree(git, 'cart', { merged })).why;
    expect(await why(forge(said(), '').merged)).toContain('gh, is not on this computer');
    const out = { code: 4, out: '', err: 'To get started, please run: gh auth login' };
    expect(await why(forge(out).merged)).toContain('not logged in');
    db.update(t.projects).set({ forge: 'gitlab' }).run();
    expect(await why(forge(pulls(B)).merged)).toContain('only GitHub');
  });

  test('a merged pull request the board knows is a hint, not a proof', async () => {
    db.insert(t.pullRequests)
      .values({
        id: 'pr1',
        forge: 'github',
        host: 'github.com',
        repoPath: 'acme/shop',
        number: 9,
        url: 'https://github.com/acme/shop/pull/9',
        projectId: 'p1',
        state: 'merged',
        sourceBranch: 'worktree-cart',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    const got = await tree(played(ahead).git, 'cart');
    expect(got.verdict).toBe('unknown');
    expect(got.why).toContain('#9');
  });

  test('what is no list of pull requests is none', () => {
    expect(readPulls('oops')).toBeNull();
    expect(readPulls('{}')).toBeNull();
    expect(readPulls('[{"number":1,"url":"javascript:x","headRefOid":"y"}]')).toEqual([]);
  });
});

test('ignored files: built ones, links and copies of the main checkout’s are no loss', () => {
  writeFileSync(join(shop, '.env'), 'A=1');
  writeFileSync(join(cart, '.env'), 'A=1');
  writeFileSync(join(cart, '.env.local'), 'B=2');
  symlinkSync(join(shop, '.env'), join(cart, '.env.link'));
  const named = [
    'node_modules/',
    'web/node_modules/',
    'npm.log',
    '.env',
    '.env.link',
    '.env.local',
    'data/',
  ];
  expect(onlyHere(named, cart, shop)).toEqual(['.env.local', 'data/']);
  writeFileSync(join(cart, '.env'), 'A=2');
  expect(onlyHere(['.env'], cart, shop)).toEqual(['.env']);
});

describe('sizes', () => {
  const du = `100\t/w/node_modules/x\n900\t/w/node_modules\n50\t/w/web/node_modules\n5\t/w/src\n1000\t/w\n`;

  test('the folders a tool makes again are named apart, each counted once', () => {
    expect(readSizes(du, '/w')).toEqual({
      bytes: 1000 * 1024,
      builtBytes: 950 * 1024,
      built: ['node_modules'],
    });
  });

  test('counted once for several who ask, and null when it took too long', async () => {
    let runs = 0;
    const ran = (timedOut: boolean) => async () => {
      runs++;
      return {
        code: 0,
        signal: null,
        out: du,
        err: '',
        stdout: Buffer.from(du),
        timedOut,
        failed: null,
      };
    };
    const sizes = new WorktreeSizes(ran(false), () => NOW);
    const both = await Promise.all([sizes.of('/w'), sizes.of('/w')]);
    expect(both.map((x) => x.bytes)).toEqual([1000 * 1024, 1000 * 1024]);
    expect(runs).toBe(1);
    expect((await new WorktreeSizes(ran(true)).of('/w')).bytes).toBeNull();
  });
});

test('the setup command of a project: one line, taken away when empty', () => {
  expect(setupOf(db, 'p1')).toBeNull();
  expect(setSetup(db, 'p1', '  npm ci && npm run build ')).toBe('npm ci && npm run build');
  expect(setupOf(db, 'p1')).toBe('npm ci && npm run build');
  expect(() => setSetup(db, 'p1', 'a\nb')).toThrow('one line');
  expect(() => setSetup(db, 'p1', 'x'.repeat(1001))).toThrow('at most');
  expect(() => setSetup(db, 'p2', 'x')).toThrow('No such project');
  expect(setSetup(db, 'p1', '')).toBeNull();
  expect(setupOf(db, 'p1')).toBeNull();
});

test('a removal can be undone for an hour', () => {
  const row = {
    id: 'r1',
    projectId: 'p1',
    path: cart,
    name: 'cart',
    branch: 'worktree-cart',
    at: NOW,
    until: NOW + UNDO_MS,
    checkout: shop,
    head: B,
  };
  noteRemoved(db, row, NOW);
  expect(removedTrees(db, NOW + UNDO_MS - 1)).toEqual([row]);
  expect(removedTrees(db, NOW + UNDO_MS)).toEqual([]);
  forgetRemoved(db, 'r1', NOW);
  expect(removedTrees(db, NOW)).toEqual([]);
});
