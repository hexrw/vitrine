import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import {
  MAX_FILE_DIFF,
  parseDiff,
  safePath,
  sessionDiff,
  sessionFileDiff,
  sumDiffs,
} from '../src/core/diff.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { DiffResponse, FileDiffResponse } from '../src/shared/types.ts';
import { child } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-diff-'));
process.env.VITRINE_HOME = join(HOME, 'vitrine');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const REPO = join(HOME, 'repo');
const WORKTREE = join(HOME, 'wt');
const FEATURE = 'aaaaaaaa-3333-4000-8000-000000000001';
const GONE = 'bbbbbbbb-3333-4000-8000-000000000002';
const MISSING = 'cccccccc-3333-4000-8000-000000000003';
const ELSEWHERE = 'dddddddd-3333-4000-8000-000000000004';
const ON_MAIN = 'eeeeeeee-3333-4000-8000-000000000005';
const MERGED = 'ffffffff-3333-4000-8000-000000000006';
const MIXED = 'abababab-3333-4000-8000-000000000007';
const OUTSIDE = 'cdcdcdcd-3333-4000-8000-000000000008';
/** A folder that is no repository, and two repositories next to it that a session worked in. */
const WORK = join(HOME, 'work');
const OTHER = join(HOME, 'work', 'other');
const THIRD = join(HOME, 'work', 'third');

async function sh(cwd: string, ...args: string[]): Promise<string> {
  const r = await child(['git', ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.org',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.org',
    },
  });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`);
  return r.out.trim();
}

function put(dir: string, path: string, content: string | Uint8Array) {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), content);
}

let db: Db;
let app: ReturnType<typeof createApp>;
const goneShas: string[] = [];
let mainSha = '';
let mergedSha = '';
const mixedShas: string[] = [];
const otherShas: string[] = [];

beforeAll(async () => {
  mkdirSync(REPO, { recursive: true });
  await sh(REPO, 'init', '-q', '-b', 'main');
  put(REPO, 'src/app.ts', 'export const a = 1;\nexport const b = 2;\n');
  put(REPO, 'old.txt', 'kept as it was\n');
  put(REPO, 'README.md', '# Shop\n');
  await sh(REPO, 'add', '-A');
  await sh(REPO, 'commit', '-q', '-m', 'first');
  await sh(REPO, 'update-ref', 'refs/remotes/origin/main', 'main');
  // staging is ahead of main: the feature branch is cut from it, so it is the base.
  await sh(REPO, 'checkout', '-q', '-b', 'staging');
  put(REPO, 'staging.txt', 'only on staging\n');
  await sh(REPO, 'add', '-A');
  await sh(REPO, 'commit', '-q', '-m', 'staging work');
  await sh(REPO, 'checkout', '-q', 'main');
  await sh(REPO, 'worktree', 'add', '-q', '-b', 'feat/cart', WORKTREE, 'staging');
  put(WORKTREE, 'src/app.ts', 'export const a = 1;\nexport const b = 3;\nexport const c = 4;\n');
  await sh(WORKTREE, 'mv', 'old.txt', 'new.txt');
  put(WORKTREE, 'logo.bin', new Uint8Array([0, 1, 2, 3, 0, 255, 0, 7]));
  await sh(WORKTREE, 'add', '-A');
  await sh(WORKTREE, 'commit', '-q', '-m', 'cart: rename, logo, constants');
  put(WORKTREE, 'big.txt', `${'0123456789'.repeat(8)}\n`.repeat(4000));
  await sh(WORKTREE, 'add', '-A');
  await sh(WORKTREE, 'commit', '-q', '-m', 'cart: a big file');
  // Not committed: an edit and a new file.
  put(WORKTREE, 'README.md', '# Shop\n\nNow with a cart.\n');
  put(WORKTREE, 'notes/todo.md', 'remember the tax\n');

  // A branch whose commits the session made, then deleted.
  await sh(REPO, 'checkout', '-q', '-b', 'feat/gone', 'main');
  put(REPO, 'gone.txt', 'one\n');
  await sh(REPO, 'add', '-A');
  await sh(REPO, 'commit', '-q', '-m', 'gone one');
  goneShas.push(await sh(REPO, 'rev-parse', '--short', 'HEAD'));
  put(REPO, 'gone.txt', 'one\ntwo\n');
  await sh(REPO, 'commit', '-q', '-am', 'gone two');
  goneShas.push(await sh(REPO, 'rev-parse', 'HEAD'));
  await sh(REPO, 'checkout', '-q', 'main');
  await sh(REPO, 'branch', '-q', '-D', 'feat/gone');
  // A session that committed straight onto main.
  put(REPO, 'direct.txt', 'on main\n');
  await sh(REPO, 'add', '-A');
  await sh(REPO, 'commit', '-q', '-m', 'direct');
  mainSha = await sh(REPO, 'rev-parse', 'HEAD');
  // A branch merged into main by fast-forward: nothing left past its base.
  await sh(REPO, 'checkout', '-q', '-b', 'feat/merged');
  put(REPO, 'merged.txt', 'merged\n');
  await sh(REPO, 'add', '-A');
  await sh(REPO, 'commit', '-q', '-m', 'merged work');
  mergedSha = await sh(REPO, 'rev-parse', 'HEAD');
  await sh(REPO, 'checkout', '-q', 'main');
  await sh(REPO, 'merge', '-q', '--ff-only', 'feat/merged');
  // The session's commits with someone else's in between, on a branch since deleted.
  await sh(REPO, 'checkout', '-q', '-b', 'feat/mixed');
  for (const name of ['mine-1', 'theirs', 'mine-2']) {
    put(REPO, `${name}.txt`, `${name}\n`);
    await sh(REPO, 'add', '-A');
    await sh(REPO, 'commit', '-q', '-m', name);
    if (name !== 'theirs') mixedShas.push(await sh(REPO, 'rev-parse', 'HEAD'));
  }
  await sh(REPO, 'checkout', '-q', 'main');
  await sh(REPO, 'branch', '-q', '-D', 'feat/mixed');

  // A session in WORK committed twice in OTHER and left edits in THIRD.
  for (const dir of [OTHER, THIRD]) {
    mkdirSync(dir, { recursive: true });
    await sh(dir, 'init', '-q', '-b', 'main');
    put(dir, 'base.md', 'base\n');
    await sh(dir, 'add', '-A');
    await sh(dir, 'commit', '-q', '-m', 'base');
  }
  put(OTHER, 'lib.ts', 'export const x = 1;\n');
  await sh(OTHER, 'add', '-A');
  await sh(OTHER, 'commit', '-q', '-m', 'lib');
  otherShas.push(await sh(OTHER, 'rev-parse', 'HEAD'));
  put(OTHER, 'lib.ts', 'export const x = 1;\nexport const y = 2;\n');
  await sh(OTHER, 'commit', '-q', '-am', 'lib y');
  otherShas.push(await sh(OTHER, 'rev-parse', 'HEAD'));
  put(THIRD, 'notes.md', 'mine\n');
  await sh(THIRD, 'add', '-A');
  await sh(THIRD, 'commit', '-q', '-m', 'notes');
  put(THIRD, 'notes.md', 'mine\nedited\n');
  put(THIRD, 'new.md', 'new\n');
  // Someone else's change in the same checkout: not the session's.
  put(THIRD, 'base.md', 'base\nnot mine\n');

  db = open();
  store.ensureSession(db, FEATURE, { cwd: WORKTREE });
  store.ensureSession(db, GONE, { cwd: REPO });
  store.ensureSession(db, MISSING, { cwd: join(HOME, 'deleted-folder') });
  store.ensureSession(db, ELSEWHERE, { cwd: REPO });
  store.ensureSession(db, ON_MAIN, { cwd: REPO });
  store.ensureSession(db, MERGED, { cwd: REPO });
  store.ensureSession(db, MIXED, { cwd: REPO });
  const set = (id: string, fields: Partial<typeof t.sessions.$inferInsert>) =>
    db.update(t.sessions).set(fields).where(eq(t.sessions.id, id)).run();
  set(FEATURE, { branch: 'feat/cart' });
  set(GONE, { branch: 'feat/gone' });
  set(MISSING, { branch: 'feat/x', projectId: null });
  set(ELSEWHERE, { host: 'another-machine' });
  set(ON_MAIN, { branch: 'main' });
  set(MERGED, { branch: 'feat/merged' });
  set(MIXED, { branch: 'feat/mixed' });
  const commit = (sessionId: string, at: number, sha: string) =>
    db
      .insert(t.activityEvents)
      .values({ sessionId, at, kind: 'commit', text: 'c', ref: sha })
      .run();
  commit(GONE, 1, goneShas[0]!);
  commit(GONE, 2, goneShas[1]!);
  commit(GONE, 3, 'deadbeefdeadbeef');
  commit(ON_MAIN, 1, mainSha);
  commit(MERGED, 1, mergedSha);
  commit(MIXED, 1, mixedShas[0]!);
  commit(MIXED, 2, mixedShas[1]!);
  store.ensureSession(db, OUTSIDE, { cwd: WORK });
  for (const [i, sha] of otherShas.entries()) {
    db.insert(t.activityEvents)
      .values({
        sessionId: OUTSIDE,
        at: i + 1,
        kind: 'commit',
        text: 'c',
        ref: sha,
        detail: JSON.stringify({ branch: 'main', dir: OTHER }),
      })
      .run();
  }
  for (const path of [join(OTHER, 'lib.ts'), join(THIRD, 'notes.md'), join(THIRD, 'new.md')]) {
    db.insert(t.activityFiles).values({ sessionId: OUTSIDE, path, edits: 1 }).run();
  }
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
  // Some fifty git commands, each a child process.
}, 30_000);

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const file = (path: string, uncommitted = false) => sessionFileDiff(db, FEATURE, path, uncommitted);

describe('a branch in a worktree', () => {
  test('is compared with the closest base, with renames, binaries and line counts', async () => {
    const d = await sessionDiff(db, FEATURE);
    expect(d).toMatchObject({
      state: 'ready',
      reason: null,
      source: 'branch',
      branch: 'feat/cart',
      base: 'staging',
      commits: 2,
      filesTotal: 4,
    });
    expect(d.files).toEqual([
      { path: 'big.txt', oldPath: null, status: 'added', added: 4000, removed: 0, binary: false },
      {
        path: 'logo.bin',
        oldPath: null,
        status: 'added',
        added: null,
        removed: null,
        binary: true,
      },
      {
        path: 'new.txt',
        oldPath: 'old.txt',
        status: 'renamed',
        added: 0,
        removed: 0,
        binary: false,
      },
      {
        path: 'src/app.ts',
        oldPath: null,
        status: 'modified',
        added: 2,
        removed: 1,
        binary: false,
      },
    ]);
    expect(d.added).toBe(4002);
    expect(d.removed).toBe(1);
    expect(d.repository).toBe(realpathSync(WORKTREE));
  });

  test('lists changes not committed yet, untracked files included', async () => {
    const d = await sessionDiff(db, FEATURE);
    expect(d.uncommitted.map((f) => [f.path, f.status, f.added])).toEqual([
      ['README.md', 'modified', 2],
      ['notes/todo.md', 'untracked', null],
    ]);
  });

  test("a file's unified diff; binary files say so; renames show both names", async () => {
    const app = await file('src/app.ts');
    expect(app).toMatchObject({ state: 'ready', binary: false, truncated: false });
    expect(app.diff).toContain('-export const b = 2;');
    expect(app.diff).toContain('+export const c = 4;');
    expect(await file('logo.bin')).toMatchObject({ state: 'ready', binary: true, diff: null });
    expect((await file('new.txt')).diff).toContain('rename from old.txt');
    expect((await file('README.md', true)).diff).toContain('+Now with a cart.');
    expect((await file('notes/todo.md', true)).diff).toContain('+remember the tax');
  });

  test('a large diff is cut on a line boundary', async () => {
    const big = await file('big.txt');
    expect(big.truncated).toBe(true);
    expect(Buffer.byteLength(big.diff ?? '')).toBeLessThanOrEqual(MAX_FILE_DIFF);
    expect(big.diff?.endsWith('\n')).toBe(true);
  });

  test('nothing outside the diff can be read', async () => {
    for (const path of [
      '../repo/README.md',
      '/etc/passwd',
      'src/../../etc/passwd',
      'staging.txt',
      'src/app.ts\0x',
      '--output=/tmp/x',
      'src//app.ts',
    ]) {
      expect(await file(path)).toMatchObject({
        state: 'unavailable',
        reason: 'not-in-diff',
        diff: null,
      });
    }
    expect(await file('README.md')).toMatchObject({ reason: 'not-in-diff' });
    expect(safePath('src/app.ts')).toBe(true);
  });

  test('reading leaves the repository alone: the index is not rewritten', async () => {
    const index = join(REPO, '.git', 'worktrees', 'wt', 'index');
    const before = statSync(index).mtimeMs;
    await sessionDiff(db, FEATURE);
    await file('README.md', true);
    expect(statSync(index).mtimeMs).toBe(before);
  });
});

describe('when the branch is not there', () => {
  test('a deleted branch: the commits the session made, as far as git has them', async () => {
    const d = await sessionDiff(db, GONE);
    expect(d).toMatchObject({ state: 'ready', source: 'commits', commits: 2, base: null });
    expect(d.files.map((f) => [f.path, f.status, f.added])).toEqual([['gone.txt', 'added', 2]]);
    expect((await sessionFileDiff(db, GONE, 'gone.txt', false)).diff).toContain('+two');
  });

  test("only the session's own commits, not others' made in between", async () => {
    const d = await sessionDiff(db, MIXED);
    expect(d).toMatchObject({ source: 'commits', commits: 2 });
    expect(d.files.map((f) => f.path)).toEqual(['mine-1.txt', 'mine-2.txt']);
  });

  test('a session that worked on the base itself: its own commits', async () => {
    const d = await sessionDiff(db, ON_MAIN);
    expect(d).toMatchObject({ state: 'ready', source: 'commits', commits: 1 });
    expect(d.files.map((f) => f.path)).toEqual(['direct.txt']);
  });

  test('a branch merged into its base: its own commits rather than an empty diff', async () => {
    const d = await sessionDiff(db, MERGED);
    expect(d).toMatchObject({
      state: 'ready',
      source: 'commits',
      branch: 'feat/merged',
      commits: 1,
    });
    expect(d.files.map((f) => f.path)).toEqual(['merged.txt']);
  });

  test('a folder that is gone, another machine: unavailable, never an error', async () => {
    expect(await sessionDiff(db, MISSING)).toMatchObject({
      state: 'unavailable',
      reason: 'no-repository',
      files: [],
    });
    expect(await sessionDiff(db, ELSEWHERE)).toMatchObject({
      state: 'unavailable',
      reason: 'other-host',
    });
    const res = await app.request(`/api/sessions/${MISSING}/diff`);
    expect(res.status).toBe(200);
  });
});

describe('a session that worked in other repositories than its folder', () => {
  test('answers with each repository it committed to or edited in, the first one on top', async () => {
    const d = await sessionDiff(db, OUTSIDE);
    expect(d).toMatchObject({
      state: 'ready',
      reason: null,
      source: 'commits',
      repository: realpathSync(OTHER),
      commits: 2,
    });
    expect(d.files.map((f) => [f.path, f.status, f.added])).toEqual([['lib.ts', 'added', 2]]);
    expect(
      d.repositories?.map((r) => [
        r.repository,
        r.state,
        r.source,
        r.commits,
        r.files.map((f) => f.path),
        r.uncommitted.map((f) => [f.path, f.status]),
      ]),
    ).toEqual([
      [realpathSync(OTHER), 'ready', 'commits', 2, ['lib.ts'], []],
      [
        realpathSync(THIRD),
        'ready',
        null,
        0,
        [],
        [
          ['new.md', 'untracked'],
          ['notes.md', 'modified'],
        ],
      ],
    ]);
  });

  test("a file's diff names its repository; nothing else there can be read", async () => {
    const third = realpathSync(THIRD);
    const notes = await sessionFileDiff(db, OUTSIDE, 'notes.md', true, third);
    expect(notes).toMatchObject({ state: 'ready' });
    expect(notes.diff).toContain('+edited');
    expect((await sessionFileDiff(db, OUTSIDE, 'lib.ts', false)).diff).toContain('+export const y');
    for (const [path, repo] of [
      ['base.md', third],
      ['notes.md', realpathSync(REPO)],
      ['notes.md', '/etc'],
    ] as const) {
      expect(await sessionFileDiff(db, OUTSIDE, path, true, repo)).toMatchObject({
        state: 'unavailable',
        diff: null,
      });
    }
    const res = await app.request(
      `/api/sessions/${OUTSIDE}/diff/file?path=notes.md&uncommitted=1&repository=${encodeURIComponent(third)}`,
    );
    expect(((await res.json()) as FileDiffResponse).diff).toContain('+edited');
  });

  test('a session in one repository lists just that one', async () => {
    const d = await sessionDiff(db, FEATURE);
    expect(d.repositories?.map((r) => [r.repository, r.filesTotal])).toEqual([
      [realpathSync(WORKTREE), 4],
    ]);
  });
});

describe('the API', () => {
  test('diff and file diff; a path is required', async () => {
    const d = (await (await app.request(`/api/sessions/${FEATURE}/diff`)).json()) as DiffResponse;
    expect(d.files).toHaveLength(4);
    const f = (await (
      await app.request(
        `/api/sessions/${FEATURE}/diff/file?path=${encodeURIComponent('src/app.ts')}`,
      )
    ).json()) as FileDiffResponse;
    expect(f.diff).toContain('@@');
    const u = (await (
      await app.request(`/api/sessions/${FEATURE}/diff/file?path=README.md&uncommitted=1`)
    ).json()) as FileDiffResponse;
    expect(u.state).toBe('ready');
    expect((await app.request(`/api/sessions/${FEATURE}/diff/file`)).status).toBe(400);
    expect((await app.request('/api/sessions/nope/diff')).status).toBe(404);
  });
});

describe('parsing', () => {
  test('several commits add up per path; a file that ends up deleted says so', () => {
    expect(
      sumDiffs(
        'A\0a.ts\0M\0b.ts\0M\0a.ts\0D\0b.ts\0',
        '5\t0\ta.ts\0' + '1\t1\tb.ts\0' + '2\t1\ta.ts\0' + '0\t9\tb.ts\0',
      ),
    ).toEqual([
      { path: 'a.ts', oldPath: null, status: 'added', added: 7, removed: 1, binary: false },
      { path: 'b.ts', oldPath: null, status: 'deleted', added: 1, removed: 10, binary: false },
    ]);
  });

  test('name-status and numstat with -z, renames included', () => {
    expect(
      parseDiff(
        'M\0a.ts\0R090\0b.ts\0c.ts\0A\0d.png\0',
        '3\t1\ta.ts\0' + '1\t1\t\0b.ts\0c.ts\0' + '-\t-\td.png\0',
      ),
    ).toEqual([
      { path: 'a.ts', oldPath: null, status: 'modified', added: 3, removed: 1, binary: false },
      { path: 'c.ts', oldPath: 'b.ts', status: 'renamed', added: 1, removed: 1, binary: false },
      { path: 'd.png', oldPath: null, status: 'added', added: null, removed: null, binary: true },
    ]);
  });
});
