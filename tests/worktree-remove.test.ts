// Removing a worktree and making it again (src/core/worktree-remove.ts, docs/worktrees.md): what is
// refused, and what git is told, over a git that is played.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import type { Db } from '../src/core/db.ts';
import type { GitAnswer } from '../src/core/worktree-git.ts';
import { type RemoveDeps, removeWorktree, undoRemoval } from '../src/core/worktree-remove.ts';
import { removedTrees } from '../src/core/worktree-setup.ts';
import { WorktreeSizes } from '../src/core/worktree-size.ts';
import { listProjectWorktrees } from '../src/core/worktrees.ts';
import type { Worktree, WorktreeRemoveRequest } from '../src/shared/types.ts';
import { B, C, fakeShop, NOW, said } from './worktrees-fake.ts';

const fake = fakeShop();
const { shop, cart, pay, BASE, LIST, played } = fake;
let db: Db;
beforeEach(() => {
  db = fake.store();
});
afterAll(fake.clean);

const AHEAD = { [`shop/.claude/worktrees/cart: rev-list --count ${B}`]: said('2\n') };
const CHANGED = { 'shop/.claude/worktrees/cart: status': said('? a.txt\0') };
const TIP = { 'shop: rev-parse --verify refs/heads/worktree-cart': said(`${B}\n`) };

function setUp(answers: Record<string, GitAnswer> = {}, more: Partial<RemoveDeps> = {}) {
  const { git } = played({ ...BASE, ...answers });
  const did: string[] = [];
  /** Of each: the folder whose hooks and filters do not run with it. */
  const quiet: (string | null)[] = [];
  const deps: RemoveDeps = {
    git,
    now: () => NOW,
    heavy: () => [],
    merged: null,
    sizes: new WorktreeSizes(
      async (path) => ({
        code: 0,
        signal: null,
        out: `2048\t${path}\n`,
        err: '',
        stdout: Buffer.alloc(0),
        timedOut: false,
        failed: null,
      }),
      () => NOW,
    ),
    act: async (cwd, args, _, without) => {
      did.push(`${cwd === shop ? 'shop' : cwd}: ${args.join(' ')}`);
      quiet.push(without ?? null);
      return said();
    },
    ...more,
  };
  const shown = async (path: string): Promise<Worktree> => {
    const [checkout] = await listProjectWorktrees(db, deps);
    const tree = checkout?.trees.find((x) => x.path === path);
    if (!tree) throw new Error(`no ${path}`);
    return tree;
  };
  const remove = async (path: string, rest: Partial<WorktreeRemoveRequest> = {}) =>
    removeWorktree(
      db,
      { project: 'p1', path, mark: rest.mark ?? (await shown(path)).mark, ...rest },
      deps,
    );
  return { did, quiet, deps, shown, remove };
}

describe('a safe one', () => {
  test('goes without force, its branch stays, and the hour of the undo begins', async () => {
    const { did, remove } = setUp();
    const got = await remove(cart);
    expect(did).toEqual([`shop: worktree remove -- ${cart}`]);
    expect(got).toMatchObject({
      freed: 2048 * 1024,
      branchDeleted: false,
      undo: { path: cart, branch: 'worktree-cart', until: NOW + 3_600_000 },
    });
    expect(removedTrees(db, NOW)).toHaveLength(1);
  });

  test('its branch goes too when that is ticked, and then there is no undo', async () => {
    const { did, quiet, remove } = setUp(TIP);
    const got = await remove(cart, { deleteBranch: true });
    expect(did[1]).toBe('shop: branch -D -- worktree-cart');
    // Each by the settings that hold where git looks at files.
    expect(quiet).toEqual([cart, shop]);
    expect(got).toMatchObject({ branchDeleted: true, undo: null });
    expect(removedTrees(db, NOW)).toEqual([]);
  });

  test('a branch that moved on meanwhile stays', async () => {
    const { did, remove } = setUp({
      'shop: rev-parse --verify refs/heads/worktree-cart': said(`${C}\n`),
    });
    expect((await remove(cart, { deleteBranch: true })).branchDeleted).toBe(false);
    expect(did).toHaveLength(1);
  });
});

describe('one with work', () => {
  test('goes only when each loss is ticked, by force only for changed files', async () => {
    const { did, remove } = setUp({ ...AHEAD, ...CHANGED });
    await expect(remove(cart)).rejects.toThrow('commits that are not merged and its changed files');
    await expect(remove(cart, { giveUp: ['files'] })).rejects.toThrow(
      'not merged: tick that first',
    );
    expect(did).toEqual([]);
    await remove(cart, { giveUp: ['commits', 'files'] });
    expect(did).toEqual([`shop: worktree remove --force -- ${cart}`]);
  });

  test('commits alone need no force', async () => {
    const { did, remove } = setUp(AHEAD);
    await remove(cart, { giveUp: ['commits'] });
    expect(did).toEqual([`shop: worktree remove -- ${cart}`]);
  });

  test('its branch is never deleted while it is not known to be merged', async () => {
    const { did, remove } = setUp({ ...AHEAD, ...TIP });
    await expect(remove(cart, { giveUp: ['commits'], deleteBranch: true })).rejects.toThrow(
      'only when it is known to be merged',
    );
    expect(did).toEqual([]);
  });
});

describe('never', () => {
  const all = { giveUp: ['commits', 'files', 'ignored'] as const };
  const everything = { giveUp: [...all.giveUp] };

  test('the main checkout', async () => {
    const { did, remove } = setUp();
    await expect(remove(shop, everything)).rejects.toThrow('own checkout');
    expect(did).toEqual([]);
  });

  test('one a session lives in, whatever is ticked', async () => {
    fake.session(db, 's1', cart, 'busy');
    const { did, remove } = setUp();
    await expect(remove(cart, everything)).rejects.toThrow('It is in use');
    expect(did).toEqual([]);
  });

  test('a locked one', async () => {
    const { did, remove } = setUp();
    await expect(remove(pay, everything)).rejects.toThrow('git keeps it locked');
    expect(did).toEqual([]);
  });

  test('one that changed since it was shown', async () => {
    const { mark } = await setUp().shown(cart);
    const { did, remove } = setUp(CHANGED);
    await expect(remove(cart, { ...everything, mark })).rejects.toThrow('changed since');
    expect(did).toEqual([]);
  });

  test('a folder that is no worktree of this project', async () => {
    const { did, remove } = setUp();
    await expect(remove('/etc', { ...everything, mark: 'x' })).rejects.toThrow('No such worktree');
    expect(did).toEqual([]);
  });
});

test('git’s own refusal is told, and nothing is noted as removed', async () => {
  const { remove } = setUp({}, { act: async () => said('', 128) });
  await expect(remove(cart)).rejects.toThrow('git did not remove it: fatal: no');
  expect(removedTrees(db, NOW)).toEqual([]);
});

describe('undo', () => {
  const gone = async (answers: Record<string, GitAnswer> = {}) => {
    const made = setUp(answers);
    const { undo } = await made.remove(cart);
    made.did.length = 0;
    return { ...made, id: undo?.id ?? '' };
  };

  test('refused while something is at the path', async () => {
    const { deps, id } = await gone();
    await expect(undoRemoval(db, id, deps)).rejects.toThrow('Something is at');
  });

  test('the same path on the same branch, once, within the hour', async () => {
    const { deps, did, id } = await gone();
    rmSync(cart, { recursive: true });
    await expect(undoRemoval(db, id, { ...deps, now: () => NOW + 3_600_000 })).rejects.toThrow(
      'no longer be undone',
    );
    expect(await undoRemoval(db, id, deps)).toEqual({ path: cart });
    expect(did).toEqual([`shop: worktree add -- ${cart} worktree-cart`]);
    await expect(undoRemoval(db, id, deps)).rejects.toThrow('no longer be undone');
  });
});

test('the list the tests play has all four', () => expect(LIST.split('\n\n')).toHaveLength(4));
