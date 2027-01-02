import { describe, expect, test } from 'bun:test';
import type { Worktree, WorktreeCheckout, WorktreesResponse } from '@shared/types';
import { overlapRow, overlapSentence } from '@shared/worktree-words';
import {
  branchMayGo,
  freeable,
  lossCount,
  lossList,
  mayRemove,
  treeLines,
  treeShape,
  treeWords,
  worthAsking,
} from './worktrees';

const tree = (over: Partial<Worktree> = {}): Worktree => ({
  path: `/w/${over.name ?? 'cart'}`,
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
  ...over,
});
const checkout = (...trees: Worktree[]): WorktreeCheckout => ({
  project: { id: 'p', name: 'shop' },
  path: '/w/shop',
  base: 'origin/main',
  trees,
  more: 0,
  problem: null,
});

describe('the list', () => {
  test('those that can go first, the longest unused before the rest, no main checkout', () => {
    const lines = treeLines([
      checkout(
        tree({ name: 'shop', main: true, verdict: null }),
        tree({ name: 'busy', verdict: 'in-use' }),
        tree({ name: 'new', usedAt: 20 }),
        tree({ name: 'old', usedAt: 10 }),
      ),
      checkout(tree({ name: 'work', verdict: 'work' }), tree({ name: 'odd', verdict: 'unknown' })),
    ]);
    expect(lines.map((x) => x.tree.name)).toEqual(['old', 'new', 'odd', 'work', 'busy']);
  });

  test('a mark with a shape of its own for each, and the word with its reason', () => {
    const session = { id: 's', title: null, lastAt: null };
    expect(treeShape(tree())).toBe('done');
    expect(treeShape(tree({ verdict: 'work' }))).toBe('idle');
    expect(treeShape(tree({ verdict: 'unknown' }))).toBe('elsewhere');
    const used = (state: 'running' | 'resting') =>
      treeShape(tree({ verdict: 'in-use', sessions: [{ ...session, state }] }));
    expect([used('running'), used('resting')]).toEqual(['working', 'asleep']);
    expect(treeWords(tree())).toBe('Safe to remove: All its commits are on origin/main');
  });

  test('the forge is asked only while a merge is not known', () => {
    const data = (...trees: Worktree[]): WorktreesResponse => ({
      checkouts: [checkout(...trees)],
      removed: [],
      now: 1,
    });
    expect(worthAsking(undefined)).toBe(false);
    expect(worthAsking(data(tree(), tree({ main: true, merged: 'unknown' })))).toBe(false);
    expect(worthAsking(data(tree({ merged: 'unknown' })))).toBe(true);
  });

  test('what can be freed: only what was counted, of those that can go', () => {
    const lines = treeLines([
      checkout(tree({ name: 'a' }), tree({ name: 'b' }), tree({ name: 'c', verdict: 'work' })),
    ]);
    const sizes: Record<string, number | null> = { '/w/a': 100, '/w/c': 5 };
    expect(freeable(lines, (path) => sizes[path])).toEqual({ count: 2, bytes: 100 });
    expect(freeable(lines, () => null)).toEqual({ count: 2, bytes: null });
  });
});

describe('removing one', () => {
  const work = tree({
    verdict: 'work',
    merged: 'no',
    losses: ['commits', 'files'],
    ahead: 60,
    commits: [{ sha: '1', subject: 'Add a filter' }],
    changed: 2,
    files: [{ status: '??', path: 'a.txt' }],
  });

  test('every loss needs its tick, and nothing removes one that is held', () => {
    expect(mayRemove(tree(), new Set())).toBe(true);
    expect(mayRemove(work, new Set(['commits']))).toBe(false);
    expect(mayRemove(work, new Set(['commits', 'files']))).toBe(true);
    expect(mayRemove({ ...work, held: 'In use' }, new Set(['commits', 'files']))).toBe(false);
  });

  test('its branch only when merged', () => {
    expect(branchMayGo(tree())).toBe(true);
    expect(branchMayGo(work)).toBe(false);
    expect(branchMayGo(tree({ branch: null }))).toBe(false);
  });

  test('what goes, by name, and how much there is', () => {
    expect(lossList(work, 'commits')).toEqual([{ key: '1', text: 'Add a filter' }]);
    expect(lossList(work, 'files')).toEqual([{ key: 'a.txt', text: 'a.txt' }]);
    expect(['commits', 'files', 'ignored'].map((x) => lossCount(work, x as 'files'))).toEqual([
      60, 2, 0,
    ]);
  });
});

test('the line of a card is a sentence', () => {
  const overlap = { session: { id: 's', title: 'Pay' }, files: ['src/a.ts'], count: 3 };
  expect(overlapSentence([overlap])).toBe(
    'Also being changed in the session “Pay”: src/a.ts and 2 more',
  );
  expect(overlapSentence(null)).toBeNull();
  // On a row: which session, and how many others, in one short line.
  expect(overlapRow([overlap])).toBe(`Same files as “${overlap.session.title}”`);
  expect(overlapRow([overlap, overlap])).toMatch(/ and 1 more$/);
  expect(overlapRow([])).toBeNull();
});
