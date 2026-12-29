// The word on a worktree (src/core/worktree-verdict.ts, docs/worktrees.md): safe only when nothing
// is lost with it, and wrong towards caution.
import { describe, expect, test } from 'bun:test';
import { verdictOf, type WorktreeFacts } from '../src/core/worktree-verdict.ts';
import type { WorktreeSession } from '../src/shared/types.ts';

const MERGED: WorktreeFacts = {
  main: false,
  branch: 'worktree-cart',
  changed: 0,
  files: [],
  ignored: [],
  ahead: 0,
  merged: 'yes',
  pull: null,
  sessions: [],
  sessionCount: 0,
  base: 'origin/main',
  locked: null,
  heavy: null,
  underWay: null,
  fresh: false,
  submodules: false,
  problem: null,
  mergedNote: null,
};
const of = (facts: Partial<WorktreeFacts>) => verdictOf({ ...MERGED, ...facts });
const session = (state: WorktreeSession['state'], title: string | null = 'Fix the cart') => ({
  id: 's1',
  title,
  state,
  lastAt: 1,
});
const files = (...paths: string[]) => paths.map((path) => ({ status: ' M', path }));

describe('safe to remove', () => {
  test('merged, clean and nobody in it', () => {
    expect(of({})).toEqual({
      verdict: 'safe',
      why: 'All its commits are on origin/main',
      held: null,
      losses: [],
    });
  });

  test('squashed: the forge names the pull request', () => {
    const pull = { number: 12, url: 'https://github.com/acme/shop/pull/12' };
    expect(of({ ahead: 3, merged: 'yes', pull })).toMatchObject({
      verdict: 'safe',
      why: 'Merged with #12',
      losses: [],
    });
  });

  test('sessions that ended or were archived do not hold it', () => {
    expect(of({ sessions: [session('ended'), session('archived')] }).verdict).toBe('safe');
  });
});

describe('has work', () => {
  test('commits the forge knows no merge of', () => {
    expect(of({ ahead: 3, merged: 'no' })).toEqual({
      verdict: 'work',
      why: '3 commits not on origin/main',
      held: null,
      losses: ['commits'],
    });
  });

  test('changed files, by name, on a merged branch too', () => {
    expect(of({ changed: 1, files: files('src/a.ts') })).toMatchObject({
      verdict: 'work',
      why: '1 changed file: src/a.ts',
      losses: ['files'],
    });
    expect(of({ changed: 4, files: files('a', 'b', 'c') }).why).toBe(
      '4 changed files: a, b and 2 more',
    );
  });

  test('ignored files that are nowhere else', () => {
    expect(of({ ignored: ['.env.local'] })).toMatchObject({
      verdict: 'work',
      why: 'ignored files that are only here: .env.local',
      losses: ['ignored'],
    });
  });

  test('all of it is said, and each needs its own tick', () => {
    expect(
      of({ ahead: 1, merged: 'unknown', changed: 1, files: files('a'), ignored: ['.env'] }),
    ).toMatchObject({
      verdict: 'work',
      why: '1 commit not on origin/main; 1 changed file: a; ignored files that are only here: .env',
      losses: ['commits', 'files', 'ignored'],
    });
  });

  test('a rebase under way holds it', () => {
    const got = of({ underWay: 'A rebase' });
    expect(got.verdict).toBe('work');
    expect(got.held).toContain('A rebase is under way');
  });
});

describe('in use', () => {
  test('a session that runs or sleeps there, and says which', () => {
    expect(of({ sessions: [session('running')] })).toMatchObject({
      verdict: 'in-use',
      why: '“Fix the cart” works here',
    });
    expect(of({ sessions: [session('resting', null)] }).why).toBe(
      'a session without a name sleeps here',
    );
    expect(of({ sessions: [session('resting'), session('running', 'Add a filter')] }).why).toBe(
      '“Add a filter” and 1 other session live here',
    );
  });

  test('never removable, whatever is ticked, and work on it is still told', () => {
    const got = of({ sessions: [session('running')], changed: 1, files: files('a') });
    expect(got.held).toContain('in use');
    expect(got.losses).toEqual(['files']);
  });

  test('a dev server, and a lock of git’s', () => {
    expect(of({ heavy: 'A dev server' })).toMatchObject({
      verdict: 'in-use',
      why: 'A dev server runs here',
    });
    expect(of({ locked: '' }).why).toBe('git keeps it locked');
    expect(of({ locked: 'on a USB drive' }).why).toBe('git keeps it locked: on a USB drive');
  });
});

test('a worktree somebody just made or used, with no session known, is not free', () => {
  const got = of({ fresh: true });
  expect(got.verdict).toBe('in-use');
  expect(got.held).toContain('in the last minutes');
});

describe('unknown', () => {
  test('commits, and nobody could say whether they were merged', () => {
    expect(of({ ahead: 3, merged: 'unknown' })).toEqual({
      verdict: 'unknown',
      why: 'Merged or not is unknown: 3 commits not on origin/main',
      held: null,
      losses: ['commits'],
    });
    expect(of({ ahead: 1, merged: 'unknown', mergedNote: 'no GitHub CLI here' }).why).toBe(
      'Merged or not is unknown: 1 commit not on origin/main (no GitHub CLI here)',
    );
  });

  test('what could not be read is never safe, nor removed', () => {
    for (const facts of [{ changed: null }, { ahead: null }, { problem: 'git took too long' }]) {
      const got = of(facts);
      expect(got.verdict).toBe('unknown');
      expect(got.held).toContain('could not read it');
    }
  });

  test('submodules are not looked into', () => {
    const got = of({ submodules: true });
    expect(got.verdict).toBe('unknown');
    expect(got.held).toContain('submodules');
  });
});

test('the main checkout has no word and is never removed', () => {
  const got = of({ main: true, changed: 2, files: files('a', 'b') });
  expect(got.verdict).toBeNull();
  expect(got.held).toContain('never removes');
});
