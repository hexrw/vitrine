// What `vitrine worktrees` prints (src/core/worktree-lines.ts) and the words the page and the
// command share (src/shared/worktree-words.ts). docs/worktrees.md.
import { expect, test } from 'bun:test';
import { conflictLines, worktreeLines } from '../src/core/worktree-lines.ts';
import type { Worktree, WorktreeCheckout } from '../src/shared/types.ts';
import { overlapsLine } from '../src/shared/worktree-words.ts';

const tree = (more: Partial<Worktree>): Worktree => ({
  path: '/w/cart',
  name: 'cart',
  main: false,
  branch: 'worktree-cart',
  head: 'a',
  changed: 0,
  files: [],
  ignored: [],
  ahead: 0,
  behind: 0,
  commits: [],
  merged: 'yes',
  pull: null,
  sessions: [],
  sessionCount: 0,
  usedAt: null,
  stashes: 0,
  verdict: 'safe',
  why: 'All its commits are on origin/main',
  held: null,
  losses: [],
  mark: 'm',
  ...more,
});
const checkout = (more: Partial<WorktreeCheckout>): WorktreeCheckout => ({
  project: { id: 'p1', name: 'shop' },
  path: '/w/shop',
  base: 'origin/main',
  trees: [],
  more: 0,
  setup: null,
  problem: null,
  ...more,
});

test('a word and a reason for each, the main checkout left out', () => {
  const trees = [
    tree({ name: 'shop', main: true, verdict: null }),
    tree({ stashes: 1 }),
    tree({ name: 'pay', branch: null, verdict: 'in-use', why: '“Pay\x1b[2J” works here' }),
  ];
  expect(worktreeLines([checkout({ trees, more: 2 })])).toEqual([
    'shop  /w/shop, compared with origin/main',
    '  Safe to remove  cart (worktree-cart): All its commits are on origin/main',
    '                  a stash made on its branch, kept by the repository',
    '  In use          pay (no branch): “Pay [2J” works here',
    '  and 2 more, which were not read',
    '',
    'The owner removes one on the project’s page in Vitrine, under Worktrees.',
  ]);
});

test('none at all, and a project that could not be read', () => {
  expect(worktreeLines([])).toEqual(['no project has a worktree beside its main checkout']);
  expect(worktreeLines([checkout({ base: null, problem: 'fatal: no' })])).toEqual([
    'shop  /w/shop',
    '  could not be read: fatal: no',
  ]);
});

test('the files more than one of them changes', () => {
  const of = (name: string, files: string[]) => ({
    path: `/w/${name}`,
    name,
    sessions: [{ id: `${name}-session`, title: name === 'cart' ? 'Fix it' : null }],
    files,
  });
  const trees = [of('cart', ['b', 'a', 'x']), of('pay', ['a', 'b', 'y'])];
  expect(conflictLines({ checkouts: [{ path: '/w/shop', trees }] })).toEqual([
    '/w/shop',
    '  a: cart (“Fix it”) and pay (“pay-sess”)',
    '  b: cart (“Fix it”) and pay (“pay-sess”)',
  ]);
  expect(conflictLines({ checkouts: [{ path: '/w/shop', trees: trees.slice(1) }] })).toEqual([
    'no file is being changed in two worktrees that have a live session',
  ]);
});

test('the line of a card', () => {
  const session = { id: 's2', title: 'Fix the cart' };
  const one = { session, files: ['src/a.ts'], count: 1 };
  expect(overlapsLine([one])).toBe('also being changed in the session “Fix the cart”: src/a.ts');
  expect(overlapsLine([{ ...one, count: 3 }, one])).toBe(
    'also being changed in the session “Fix the cart”: src/a.ts and 2 more; and in 1 more',
  );
  expect(overlapsLine([])).toBeNull();
  expect(overlapsLine(undefined)).toBeNull();
});
