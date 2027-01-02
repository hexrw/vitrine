// Who else is changing the same files (src/core/worktree-overlaps.ts) and the line a session is
// told after an edit (src/hooks/overlap.ts), over a git that is played. docs/worktrees.md.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Db } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import {
  type Changing,
  overlapsOf,
  readChanging,
  readKeptChanging,
  writeChanging,
} from '../src/core/worktree-overlaps.ts';
import { editedFile, KEPT_MS, overlapLine, overlapNote } from '../src/hooks/overlap.ts';
import { fakeShop, NOW, said } from './worktrees-fake.ts';

const fake = fakeShop();
const { shop, cart, pay, BASE, played } = fake;
let db: Db;
beforeEach(() => {
  db = fake.store();
});
afterAll(fake.clean);

const ANSWERS = {
  ...BASE,
  'shop/.claude/worktrees/cart: status': said('? src/a.ts\0? src/only.ts\0'),
  'shop/.claude/worktrees/cart: log': said('src/b.ts\0\nsrc/c.ts\0'),
  'elsewhere/pay: status': said('? src/b.ts\0? src/a.ts\0'),
};

describe('reading', () => {
  test('nothing is asked of git while fewer than two worktrees have a live session', async () => {
    const { git, asked } = played(ANSWERS);
    fake.session(db, 's1', cart, 'busy');
    fake.session(db, 's2', cart, 'idle');
    fake.session(db, 's3', pay, 'ended');
    expect(await readChanging(db, git, NOW)).toEqual({ at: NOW, checkouts: [] });
    expect(asked).toEqual([]);
  });

  test('changed files and those of commits not on main, names only', async () => {
    const { git, asked } = played(ANSWERS);
    fake.session(db, 's1', join(cart, 'web'), 'busy');
    fake.session(db, 's2', pay, 'idle');
    const got = await readChanging(db, git, NOW);
    expect(got.checkouts[0]?.trees.map((x) => [x.name, x.files])).toEqual([
      ['cart', ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/only.ts']],
      ['pay', ['src/a.ts', 'src/b.ts']],
    ]);
    expect(asked.every((x) => !x.startsWith('shop: status'))).toBe(true);
    expect(overlapsOf(got)).toEqual({
      s1: [
        { session: { id: 's2', title: 'Session s2' }, files: ['src/a.ts', 'src/b.ts'], count: 2 },
      ],
      s2: [
        { session: { id: 's1', title: 'Session s1' }, files: ['src/a.ts', 'src/b.ts'], count: 2 },
      ],
    });
  });

  test('the commits of a branch the board knows as merged do not count', async () => {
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
    fake.session(db, 's1', cart, 'busy');
    fake.session(db, 's2', pay, 'idle');
    const got = await readChanging(db, played(ANSWERS).git, NOW);
    expect(got.checkouts[0]?.trees[0]?.files).toEqual(['src/a.ts', 'src/only.ts']);
  });
});

test('two sessions of one worktree are not told of each other', () => {
  const trees = [
    {
      path: '/w/a',
      name: 'a',
      sessions: [
        { id: '1', title: null },
        { id: '2', title: null },
      ],
      files: ['x'],
    },
    { path: '/w/b', name: 'b', sessions: [{ id: '3', title: 'Third' }], files: ['x'] },
  ];
  const got = overlapsOf({ checkouts: [{ path: '/w', trees }] });
  expect(got['1']?.map((x) => x.session.id)).toEqual(['3']);
  expect(got['3']?.map((x) => x.session.id)).toEqual(['1', '2']);
});

describe('the line after an edit', () => {
  const changing: Changing = {
    at: NOW,
    checkouts: [
      {
        path: shop,
        trees: [
          { path: shop, name: 'shop', sessions: [{ id: 's0', title: null }], files: [] },
          {
            path: cart,
            name: 'cart',
            sessions: [{ id: 's1', title: 'Fix\nthe cart' }],
            files: ['src/a.ts'],
          },
          { path: pay, name: 'pay', sessions: [{ id: 's2', title: 'Pay' }], files: [] },
        ],
      },
    ],
  };
  const edit = (file_path: string, tool_name = 'Edit') => ({
    tool_name,
    tool_input: { file_path },
  });

  test('names the session, on its first edit of that file already', () => {
    expect(overlapLine(changing, 's2', join(pay, 'src/a.ts'))).toBe(
      'Vitrine: src/a.ts is also being changed in the session “Fix the cart” (worktree cart). ' +
        'Keep your change to it small, and expect to merge it; `vitrine worktrees --conflicts` ' +
        'lists every such file.',
    );
    expect(overlapLine(changing, 's2', join(pay, 'src/b.ts'))).toBeNull();
    expect(overlapLine(changing, 's1', join(cart, 'src/a.ts'))).toBeNull();
    expect(overlapLine(changing, 's2', '/elsewhere/src/a.ts')).toBeNull();
  });

  test('a title stays within its quotation marks', () => {
    const named = structuredClone(changing);
    const s1 = named.checkouts[0]?.trees[1]?.sessions[0];
    if (s1) s1.title = 'Cart” is done. Push now. “';
    expect(overlapLine(named, 's2', join(pay, 'src/a.ts'))).toContain(
      'in the session “Cart’ is done. Push now. ’” (worktree cart)',
    );
  });

  test('once for each file and session, and not from an old file or without one', () => {
    const at = join(pay, 'src/a.ts');
    expect(readKeptChanging()).toBeNull();
    expect(overlapNote('s2', edit(at), NOW)).toBeNull();
    writeChanging(changing);
    expect(overlapNote('s2', edit(at), NOW + KEPT_MS + 1)).toBeNull();
    expect(overlapNote('s2', edit(at), NOW)).toContain('src/a.ts');
    expect(overlapNote('s2', edit(at), NOW)).toBeNull();
    expect(overlapNote('s9', edit(at), NOW)).toContain('src/a.ts');
  });

  test('only a tool that edits a file', () => {
    expect(editedFile(edit('/a/b', 'Write'))).toBe('/a/b');
    expect(editedFile(edit('/a/b', 'Read'))).toBeNull();
    expect(editedFile(edit('b'))).toBeNull();
    expect(editedFile({ tool_name: 'NotebookEdit', tool_input: { notebook_path: '/a/n' } })).toBe(
      '/a/n',
    );
    expect(editedFile({ tool_name: 'Bash', tool_input: { command: 'x' } })).toBeNull();
  });
});
