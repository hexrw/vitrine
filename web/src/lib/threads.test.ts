import { describe, expect, test } from 'bun:test';
import type { HostedSession, ThreadSession } from '@shared/types';
import { groupSessions, type StateKey, visibleIds } from './terminal-list';
import {
  fromWords,
  headAround,
  newBranch,
  strayWords,
  type ThreadView,
  threadCounts,
  threadGroups,
  threadIds,
  threadLinks,
  threadPath,
  threadRows,
  toggleThread,
  unfoldAround,
  withBranches,
} from './threads';

const LABEL: Record<StateKey, string> = {
  needs: 'Needs you',
  working: 'Working',
  idle: 'Idle',
  elsewhere: 'Running elsewhere',
  sleeping: 'Sleeping',
};

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: '/Users/me/Work/shop',
  claudeSessionId: `c-${id}`,
  backing: 'terminal',
  state: 'sleeping',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: null,
  exitedAt: null,
  viewers: 0,
  lastAttachedAt: null,
  status: null,
  waitingFor: null,
  ...over,
});

/** A branch of `parent`, in the thread of `root`, made at `at`. */
const branch = (
  id: string,
  parent: string,
  at: number,
  root = parent,
  over: Partial<HostedSession> = {},
): HostedSession =>
  hosted(id, {
    parentId: `c-${parent}`,
    branchOf: { id: `c-${parent}`, title: parent },
    threadRoot: `c-${root}`,
    branchedAt: at,
    ...over,
  });

const view = (over: Partial<ThreadView> = {}): ThreadView => ({
  collapsed: [],
  order: 'attention',
  open: null,
  filtering: false,
  isNew: () => false,
  ...over,
});

/** The rows in short: a head with its branches in brackets, `-` before them when folded. */
const drawn = (run: readonly HostedSession[], v = view()) =>
  threadRows(run, v).map((r) =>
    r.branches.length === 0
      ? r.session.id
      : `${r.session.id} ${r.folded ? '-' : ''}[${r.branches.map((s) => s.id).join(' ')}]`,
  );

const cart = hosted('cart');
const layout = branch('layout', 'cart', 20);
const cache = branch('cache', 'cart', 10);
const deep = branch('deep', 'layout', 30, 'cart');
const notes = hosted('notes');

describe('which rows a thread takes', () => {
  test('a list without branches is as it was', () => {
    const run = [notes, cart];
    expect(threadRows(run, view()).map((r) => r.session)).toEqual(run);
    expect(threadRows(run, view()).every((r) => !r.folded && r.strayOf === null)).toBe(true);
  });

  test('branches come under the first session in the order made, a branch of a branch too', () => {
    expect(drawn([layout, deep, cart, notes, cache])).toEqual([
      'cart -[cache layout deep]',
      'notes',
    ]);
  });

  test('the thread comes where its first member does, by hand or by name where its head does', () => {
    const run = [layout, notes, cart];
    expect(drawn(run, view({ order: 'active' }))).toEqual(['cart -[layout]', 'notes']);
    for (const order of ['manual', 'name', 'created'] as const) {
      expect(drawn(run, view({ order }))).toEqual(['notes', 'cart -[layout]']);
    }
  });

  test('a branch whose thread is elsewhere is a row of its own that says what it came from', () => {
    const rows = threadRows([notes, layout], view());
    expect(rows.map((r) => r.strayOf)).toEqual([null, { id: 'c-cart', title: 'cart' }]);
    const gone = branch('gone', 'old', 5, 'old', { branchOf: { id: 'c-old', title: null } });
    expect(threadRows([gone], view())[0]?.strayOf).toEqual({ id: 'c-old', title: null });
  });

  test('without the first session, a branch still comes under the branch it was copied from', () => {
    expect(drawn([deep, layout])).toEqual(['layout -[deep]']);
    // With what lies between them gone, the thread's first session is still its place.
    expect(drawn([deep, cart])).toEqual(['cart -[deep]']);
  });

  test('links that go in a circle end', () => {
    const a = branch('a', 'b', 1, 'gone');
    const b = branch('b', 'a', 2, 'gone');
    expect(threadRows([a, b], view()).length).toBeLessThanOrEqual(2);
  });
});

describe('folding', () => {
  const run = [cart, layout, cache];

  test('folded by default, open for the open session, a new branch and a search', () => {
    expect(drawn(run)).toEqual(['cart -[cache layout]']);
    for (const open of ['cart', 'layout']) {
      expect(drawn(run, view({ open }))).toEqual(['cart [cache layout]']);
    }
    expect(drawn(run, view({ open: 'notes' }))).toEqual(['cart -[cache layout]']);
    expect(drawn(run, view({ isNew: (s) => s.id === 'cache' }))).toEqual(['cart [cache layout]']);
    expect(drawn(run, view({ filtering: true }))).toEqual(['cart [cache layout]']);
  });

  test('what was folded or opened by hand stays so', () => {
    const opened = toggleThread(['p:shop'], 'cart', true);
    expect(drawn(run, view({ collapsed: opened }))).toEqual(['cart [cache layout]']);
    const folded = toggleThread(opened, 'cart', false);
    expect(folded).toHaveLength(2);
    expect(folded).toContain('p:shop');
    expect(drawn(run, view({ collapsed: folded, open: 'cache' }))).toEqual([
      'cart -[cache layout]',
    ]);
    // A filter shows what it matched, folded by hand or not.
    expect(drawn(run, view({ collapsed: folded, filtering: true }))).toEqual([
      'cart [cache layout]',
    ]);
  });

  test('links that lead back to each other hide no row', () => {
    const one = branch('one', 'two', 1, 'two');
    const two = branch('two', 'one', 2, 'one');
    for (const order of ['attention', 'created'] as const) {
      expect(drawn([one, two], view({ order }))).toHaveLength(2);
    }
  });

  test('a folded thread says how many of its branches need the owner and work', () => {
    const asks = branch('asks', 'cart', 1, 'cart', { state: 'running', status: 'waiting' });
    const works = branch('works', 'cart', 2, 'cart', { state: 'running', status: 'busy' });
    expect(threadCounts([asks, works, layout])).toEqual({ needs: 1, working: 1 });
  });
});

describe('a new branch', () => {
  test('is new until the owner looked at it, here or elsewhere', () => {
    expect(newBranch(layout, undefined, 5)).toBe(true);
    expect(newBranch(layout, 25, 5)).toBe(false);
    expect(newBranch({ ...layout, lastAttachedAt: 25 }, undefined, 5)).toBe(false);
    // Made before this browser kept marks, and a session that is no branch.
    expect(newBranch(layout, undefined, 100)).toBe(false);
    expect(newBranch(cart, undefined, 0)).toBe(false);
  });
});

describe('the keys and moves of the list', () => {
  const sessions = [cart, layout, notes, cache];
  const groups = (collapsed: string[] = []) =>
    groupSessions(sessions, 'none', 'attention', collapsed, LABEL);

  test('pass over the branches of a folded thread, and walk those of an open one', () => {
    const shown = (v: ThreadView) => visibleIds(groups(), (run) => threadIds(run, v));
    expect(shown(view())).toEqual(['cart', 'notes']);
    expect(shown(view({ open: 'cart' }))).toEqual(['cart', 'cache', 'layout', 'notes']);
  });

  test('a branch goes by its session, and a session moves with its branches', () => {
    expect(headAround(groups(), 'layout', view())).toBe('cart');
    expect(headAround(groups(), 'notes', view())).toBe('notes');
    const moved = withBranches(groups(), [cart, notes], view()).map((s) => s.id);
    expect(moved).toEqual(['cart', 'cache', 'layout', 'notes']);
    expect(withBranches(groups(), [layout], view()).map((s) => s.id)).toEqual(['layout']);
  });

  test('jumping to a branch opens a thread folded by hand', () => {
    const collapsed = toggleThread([], 'cart', false);
    const v = view({ collapsed, open: 'layout' });
    expect(threadIds(sessions, v)).toEqual(['cart', 'notes']);
    const next = { ...v, collapsed: unfoldAround(groups(), 'layout', v) };
    expect(threadIds(sessions, next)).toEqual(['cart', 'cache', 'layout', 'notes']);
  });
});

describe('after a rewind', () => {
  const was = { id: 'c-was', title: 'cart', at: 40 };
  const rewound = hosted('rewound', { rewoundFrom: [was] });

  test('the conversation as it was folds under the session, with or without branches', () => {
    const [row] = threadRows([rewound, notes], view());
    expect(row).toMatchObject({ branches: [], before: [was], folded: true });
    const open = threadRows([rewound], view({ open: 'rewound' }))[0];
    expect(open?.folded).toBe(false);
    const other = branch('other', 'rewound', 50);
    expect(threadRows([rewound, other], view())[0]).toMatchObject({
      session: { id: 'rewound' },
      branches: [{ id: 'other' }],
      before: [was],
    });
    expect(threadRows([notes], view())[0]).toMatchObject({ before: [], folded: false });
    // A branch that was rewound: under the thread's first session too, one level deep.
    const back = branch('back', 'cart', 50, 'cart', { rewoundFrom: [was] });
    expect(threadRows([cart, back], view())[0]).toMatchObject({ before: [was] });
  });
});

describe("the open session's bar", () => {
  const all = [cart, layout, notes, cache, deep];
  const links = (s: HostedSession) => threadLinks(s, all, (x) => x.id.toUpperCase());

  test('names what it was branched from and its own branches, each where it opens', () => {
    expect(links(cart)).toEqual({
      from: null,
      siblings: [],
      branches: [
        { id: 'c-cache', title: 'CACHE', hosted: 'cache' },
        { id: 'c-layout', title: 'LAYOUT', hosted: 'layout' },
      ],
    });
    expect(links(deep).from).toEqual({ id: 'c-layout', title: 'LAYOUT', hosted: 'layout' });
    expect(links(notes)).toEqual({ from: null, siblings: [], branches: [] });
  });

  test('names the other branches of what it was branched from, never itself', () => {
    expect(links(layout).siblings).toEqual([{ id: 'c-cache', title: 'CACHE', hosted: 'cache' }]);
    expect(links(cache).siblings.map((s) => s.hosted)).toEqual(['layout']);
    expect(links(deep).siblings).toEqual([]);
  });

  test('the thread in groups, for the menu and a phone’s sheet: only those with a session', () => {
    const groups = (s: HostedSession) =>
      threadGroups(s, all, (x) => x.id).map((g) => [g.title, ...g.links.map(threadPath)]);
    expect(groups(layout)).toEqual([
      ['Branched from', '/sessions/cart'],
      ['Also branched from it', '/sessions/cache'],
      ['Branches', '/sessions/deep'],
    ]);
    expect(groups(notes)).toEqual([]);
    const was = { id: 'c-was', title: 'cart', at: 40 };
    expect(groups(hosted('rewound', { rewoundFrom: [was] }))).toEqual([
      ['Before rewind', '/s/c-was'],
    ]);
  });

  test('a parent not among them opens on its own page; one Vitrine does not have, nowhere', () => {
    const known = branch('a', 'old', 1, 'old', { branchOf: { id: 'c-old', title: 'Old one' } });
    expect(links(known).from).toEqual({ id: 'c-old', title: 'Old one', hosted: null });
    const gone = branch('b', 'old', 1, 'old', { branchOf: { id: 'c-old', title: null } });
    expect(links(gone).from).toEqual({ id: 'c-old', title: null, hosted: null });
  });

  test('a branch its original’s own wake-up made says so, every other that it was branched', () => {
    const of: ThreadSession = { id: 'c-old', title: 'Old one' };
    const woken = branch('w', 'old', 1, 'old', { branchOf: { ...of, by: 'wake' } });
    const from = links(woken).from;
    expect(from).toEqual({ ...of, hosted: null, by: 'wake' });
    expect(fromWords(from ?? {})).toBe('Woken as a branch of');
    expect(fromWords(of)).toBe('Branched from');
    expect(strayWords({ ...of, by: 'wake' })).toBe('woken as a branch of Old one');
    expect(strayWords(of)).toBe('branch of Old one');
  });
});
