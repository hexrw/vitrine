// The New session dialog's endpoints (src/core/start.ts through src/server/terminals.ts): a
// project's folders, worktrees (with when each was last used), default base, usual place, recent
// first prompts and tickets; a new worktree made as `claude --worktree <name>` makes one, in a
// repository whose origin is a bare repository here, also in a repository no project holds (under
// a broad project's folder), and every refusal; folders offered while a path is typed, and what the
// server finds of a folder or a base typed. All behind the terminals' checks.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import { projectForFolder } from '../src/core/projects.ts';
import * as t from '../src/core/schema.ts';
import { linkSessionWorkItem } from '../src/core/work.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import type {
  HostedBaseResponse,
  HostedFoldersResponse,
  HostedPlaceResponse,
  HostedStartResponse,
  HostedTicketsResponse,
  HostedWorktreeResponse,
} from '../src/shared/types.ts';

setDefaultTimeout(30_000);

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-start-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
mkdirSync(process.env.HOME, { recursive: true });

const TOKEN = 'start-test-token';
const db = open();
const work = join(root, 'work');
const remote = join(work, 'kiosk.git');
const repo = join(work, 'kiosk');
const other = join(work, 'elsewhere');
// A broad project's folder (not a repository) holding a repository no project has.
const broad = join(work, 'broad');
const tool = join(broad, 'tool');
// A repository in a temporary folder of its own, outside the test's.
const throwaway = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-throwaway-')));
let projectId = '';
let base = '';
let server: ReturnType<typeof Bun.serve>;

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(
    [
      'git',
      '-c',
      'user.email=t@example.com',
      '-c',
      'user.name=Test',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, stdout: 'pipe', stderr: 'pipe' },
  );
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

const api = (path: string, init: RequestInit = {}, token: string | null = TOKEN) =>
  fetch(`${base}/api/hosted-sessions${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Vitrine-Token': token } : {}),
    },
  });

const makeWorktree = (body: Record<string, unknown>) =>
  api('/worktrees', { method: 'POST', body: JSON.stringify(body) });

async function error(res: Response, status: number): Promise<string> {
  expect(res.status).toBe(status);
  return ((await res.json()) as { error: string }).error;
}

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  // The origin: a bare repository whose default branch is trunk, one commit on it.
  git(work, 'init', '-q', '--bare', '-b', 'trunk', remote);
  git(work, 'clone', '-q', remote, repo);
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
  git(repo, 'push', '-q', 'origin', 'trunk');
  git(repo, 'remote', 'set-head', 'origin', '--auto');
  // A local commit not pushed: a new worktree must not start from it.
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'local only');
  // Another clone pushes a commit this checkout has not fetched yet.
  const pusher = join(work, 'pusher');
  git(work, 'clone', '-q', remote, pusher);
  git(pusher, 'commit', '-q', '--allow-empty', '-m', 'from elsewhere');
  git(pusher, 'push', '-q', 'origin', 'trunk');
  // An existing worktree made by Claude Code, and one made by hand beside the repository.
  git(
    repo,
    'worktree',
    'add',
    '-q',
    '--no-track',
    '-b',
    'worktree-prj-1',
    join(repo, '.claude/worktrees/prj-1'),
    'origin/trunk',
  );
  git(repo, 'worktree', 'add', '-q', '-b', 'by-hand', join(work, 'kiosk-by-hand'), 'HEAD');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(work, 'notes.txt'), 'not a folder');
  mkdirSync(join(work, '.hidden'), { recursive: true });

  projectId = projectForFolder(db, repo).id;
  // A session in the worktree registers it as one of the project's roots.
  projectForFolder(db, join(repo, '.claude/worktrees/prj-1'));

  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: join(root, 'no-daemon.sock'),
    token: () => TOKEN,
    boardToken: () => undefined,
    url: () => 'http://vitrine.test',
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(throwaway, { recursive: true, force: true });
});

describe('a project to start a session in', () => {
  test('its folder, its worktrees, the origin default branch as the base', async () => {
    const res = await api(`/start/${projectId}`);
    expect(res.status).toBe(200);
    const info = (await res.json()) as HostedStartResponse;
    expect(info.project.id).toBe(projectId);
    expect(info.folders).toHaveLength(1);
    const [folder] = info.folders;
    expect(folder?.path).toBe(repo);
    expect(folder?.git).toBe(true);
    expect(folder?.base).toBe('origin/trunk');
    expect(folder?.worktrees.map((w) => [w.name, w.branch, w.claude])).toEqual([
      ['kiosk-by-hand', 'by-hand', false],
      ['prj-1', 'worktree-prj-1', true],
    ]);
    // No session ran in it yet: its folder.
    expect(info.where).toBe('folder');
    expect(info.recentPrompts).toEqual([]);
  });

  test('a new worktree by default where its sessions ran in worktrees; recent first prompts', async () => {
    const now = Date.now();
    const sessions: [string, string, string | null][] = [
      ['s1', join(repo, '.claude/worktrees/prj-1'), 'Fix the receipt printer'],
      ['s2', join(repo, '.claude/worktrees/prj-1'), '/clear'],
      ['s3', join(work, 'kiosk-by-hand'), 'fix the  receipt printer'],
      ['s4', repo, 'Look at the card reader timeout'],
    ];
    for (const [i, [id, cwd, prompt]] of sessions.entries()) {
      db.insert(t.sessions)
        .values({
          id,
          cwd,
          project: 'kiosk',
          projectId,
          host: HOST,
          status: 'ended',
          startedAt: now,
          updatedAt: now - i,
        })
        .run();
      db.sqlite
        .query(
          'INSERT INTO activity (session_id, version, first_prompt, first_prompt_at) VALUES (?, 1, ?, ?)',
        )
        .run(id, prompt, now - i * 1000);
    }
    const info = (await (await api(`/start/${projectId}`)).json()) as HostedStartResponse;
    expect(info.where).toBe('new-worktree');
    // Newest first, each once (whitespace and case aside), slash commands left out.
    expect(info.recentPrompts).toEqual([
      'Fix the receipt printer',
      'Look at the card reader timeout',
    ]);
  });

  test('an unknown project is not found', async () => {
    expect(await error(await api('/start/nope'), 404)).toMatch(/No such project/);
  });
});

describe('a new worktree', () => {
  test('is made as claude --worktree makes it, from the origin default branch fetched fresh', async () => {
    const remoteTip = git(remote, 'rev-parse', 'trunk');
    expect(git(repo, 'rev-parse', 'origin/trunk')).not.toBe(remoteTip);
    const res = await makeWorktree({ project: projectId, folder: repo, name: 'prj-1501' });
    expect(res.status).toBe(201);
    const made = (await res.json()) as HostedWorktreeResponse;
    const path = join(repo, '.claude/worktrees/prj-1501');
    expect(made.worktree).toEqual({
      path,
      name: 'prj-1501',
      branch: 'worktree-prj-1501',
      claude: true,
    });
    expect(made.head).toBe(remoteTip);
    expect(git(path, 'rev-parse', 'HEAD')).toBe(remoteTip);
    expect(git(path, 'branch', '--show-current')).toBe('worktree-prj-1501');
    // No upstream, as Claude Code's --no-track.
    expect(() => git(path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();
    // The main checkout stays on its branch and commit.
    expect(git(repo, 'branch', '--show-current')).toBe('trunk');
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('local only');
  });

  test('from a base given by name', async () => {
    const res = await makeWorktree({
      project: projectId,
      folder: repo,
      name: 'from-head',
      base: 'trunk',
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as HostedWorktreeResponse;
    expect(made.head).toBe(git(repo, 'rev-parse', 'trunk'));
  });

  test('a name that exists is refused and the worktree there is left as it was', async () => {
    const existing = join(repo, '.claude/worktrees/prj-1');
    const before = git(existing, 'rev-parse', 'HEAD');
    writeFileSync(join(existing, 'work.txt'), 'unsaved work');
    const message = await error(
      await makeWorktree({ project: projectId, folder: repo, name: 'prj-1' }),
      409,
    );
    expect(message).toMatch(/A worktree named prj-1 already exists/);
    expect(git(existing, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(existing, 'status', '--porcelain')).toBe('?? work.txt');
    // Its branch taken by something else: refused too.
    git(repo, 'branch', 'worktree-taken', 'trunk');
    expect(
      await error(await makeWorktree({ project: projectId, folder: repo, name: 'taken' }), 409),
    ).toMatch(/The branch worktree-taken already exists/);
  });

  test('names with separators, leading dashes or dots, or other characters are refused', async () => {
    for (const name of [
      'a/b',
      'a\\b',
      '-rf',
      '--force',
      '.hidden',
      'a..b',
      'x.lock',
      'two words',
      'x'.repeat(65),
    ]) {
      const res = await makeWorktree({ project: projectId, folder: repo, name });
      expect(res.status).toBe(400);
    }
    expect(statSync(join(repo, '.claude/worktrees')).isDirectory()).toBe(true);
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(5);
  });

  test('only in a git repository here, from a real commit', async () => {
    // A folder in no repository.
    expect(
      await error(await makeWorktree({ project: projectId, folder: other, name: 'x1' }), 400),
    ).toMatch(/is not in a git repository/);
    // A file, a folder that is not there, a relative path.
    expect(
      await error(
        await makeWorktree({ project: projectId, folder: join(work, 'notes.txt'), name: 'x2' }),
        400,
      ),
    ).toMatch(/is a file, not a folder/);
    expect(
      await error(
        await makeWorktree({ project: projectId, folder: join(work, 'gone'), name: 'x3' }),
        400,
      ),
    ).toMatch(/No such folder/);
    expect(
      await error(await makeWorktree({ project: '', folder: 'kiosk', name: 'x3' }), 400),
    ).toMatch(/absolute path/);
    // An unknown project.
    expect(
      await error(await makeWorktree({ project: 'nope', folder: repo, name: 'x4' }), 404),
    ).toMatch(/No such project/);
    // A base that is no commit, or that reads as an option.
    expect(
      await error(
        await makeWorktree({ project: projectId, folder: repo, name: 'x5', base: 'no-such' }),
        400,
      ),
    ).toMatch(/Not a branch or commit/);
    expect(
      await error(
        await makeWorktree({ project: projectId, folder: repo, name: 'x6', base: '--all' }),
        400,
      ),
    ).toMatch(/Not a branch or commit/);
    expect(await error(await makeWorktree({ project: projectId, folder: repo }), 400)).toMatch(
      /expected/,
    );
    for (const name of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) {
      expect(() => statSync(join(repo, '.claude/worktrees', name))).toThrow();
    }
  });

  test('from one of its worktrees or a folder in it: in the main checkout', async () => {
    const res = await makeWorktree({
      project: projectId,
      folder: join(repo, '.claude/worktrees/prj-1'),
      name: 'from-tree',
      base: 'trunk',
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as HostedWorktreeResponse;
    expect(made.worktree.path).toBe(join(repo, '.claude/worktrees/from-tree'));
    expect(git(made.worktree.path, 'branch', '--show-current')).toBe('worktree-from-tree');
  });

  test('bare repositories, submodules, temporary folders and links are refused', async () => {
    const refused = async (folder: string, pattern: RegExp, name = 'y1') => {
      expect(await error(await makeWorktree({ project: '', folder, name }), 400)).toMatch(pattern);
      expect(() => statSync(join(folder, '.claude/worktrees', name))).toThrow();
    };
    await refused(remote, /is a bare repository/);
    // A submodule of another repository.
    const outer = join(work, 'outer');
    git(work, 'init', '-q', '-b', 'trunk', outer);
    git(outer, 'commit', '-q', '--allow-empty', '-m', 'outer');
    git(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', remote, 'inner');
    await refused(join(outer, 'inner'), /is in a submodule of/);
    // A repository in a temporary folder.
    git(throwaway, 'init', '-q', '-b', 'trunk');
    git(throwaway, 'commit', '-q', '--allow-empty', '-m', 'scratch');
    await refused(throwaway, /temporary folder/);
    // .claude a link elsewhere: worktrees are not made through it.
    const linked = join(work, 'linked');
    git(work, 'init', '-q', '-b', 'trunk', linked);
    git(linked, 'commit', '-q', '--allow-empty', '-m', 'linked');
    mkdirSync(join(work, 'away'));
    symlinkSync(join(work, 'away'), join(linked, '.claude'));
    await refused(linked, /is a symbolic link/);
    expect(() => statSync(join(work, 'away', 'worktrees'))).toThrow();
  });
});

describe('a repository no project holds, under a broad project folder', () => {
  let broadId = '';
  beforeAll(() => {
    mkdirSync(tool, { recursive: true });
    git(tool, 'init', '-q', '-b', 'trunk');
    git(tool, 'remote', 'add', 'origin', remote);
    git(tool, 'fetch', '-q', 'origin');
    git(tool, 'remote', 'set-head', 'origin', 'trunk');
    git(tool, 'reset', '-q', '--hard', 'origin/trunk');
    mkdirSync(join(tool, 'src'));
    broadId = projectForFolder(db, broad).id;
  });

  test('a folder in it: the repository, its base and worktrees', async () => {
    const res = await api(`/place?path=${encodeURIComponent(join(tool, 'src'))}`);
    expect(res.status).toBe(200);
    const place = (await res.json()) as HostedPlaceResponse;
    expect(place.path).toBe(join(tool, 'src'));
    expect(place.problem).toBeNull();
    expect(place.repository).toEqual({
      path: tool,
      git: true,
      base: 'origin/trunk',
      worktrees: [],
    });
    expect(place.worktree).toBeNull();
  });

  test('a new worktree is made in its checkout, with or without the broad project', async () => {
    for (const [name, project] of [
      ['t-1', ''],
      ['t-2', broadId],
    ] as const) {
      const res = await makeWorktree({ project, folder: join(tool, 'src'), name });
      expect(res.status).toBe(201);
      const made = (await res.json()) as HostedWorktreeResponse;
      expect(made.worktree.path).toBe(join(tool, '.claude/worktrees', name));
      expect(git(made.worktree.path, 'rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'trunk'));
    }
    // A folder in that worktree: the worktree, in the same repository.
    const tree = join(tool, '.claude/worktrees/t-1');
    const place = (await (
      await api(`/place?path=${encodeURIComponent(tree)}`)
    ).json()) as HostedPlaceResponse;
    expect(place.repository?.path).toBe(tool);
    expect(place.worktree).toBe(tree);
    expect(place.repository?.worktrees.map((w) => w.name)).toEqual(['t-1', 't-2']);
  });

  test('what is found of other folders typed', async () => {
    const place = async (path: string) =>
      (await (await api(`/place?path=${encodeURIComponent(path)}`)).json()) as HostedPlaceResponse;
    expect((await place('relative/path')).problem).toMatch(/absolute path/);
    expect((await place(join(work, 'gone'))).problem).toBe(`No such folder: ${join(work, 'gone')}`);
    expect((await place(join(work, 'notes.txt'))).problem).toMatch(/is a file, not a folder/);
    // A folder in no repository: a session starts there, no worktree.
    const plain = await place(`${broad}/`);
    expect(plain).toMatchObject({ path: broad, problem: null, repository: null });
    expect(plain.repositoryProblem).toBeNull();
    // A repository that gets none: why.
    const bare = await place(remote);
    expect(bare.problem).toBeNull();
    expect(bare.repository).toBeNull();
    expect(bare.repositoryProblem).toMatch(/bare repository/);
    expect((await place(throwaway)).repositoryProblem).toMatch(/temporary folder/);
    expect((await place('~/')).path).toBe(join(root, 'home'));
  });

  test('a base typed: the commit it names, or why not', async () => {
    const base = async (folder: string, name: string) =>
      api(`/base?folder=${encodeURIComponent(folder)}&base=${encodeURIComponent(name)}`);
    const good = (await (await base(tool, 'origin/trunk')).json()) as HostedBaseResponse;
    expect(good).toEqual({
      base: 'origin/trunk',
      commit: git(remote, 'rev-parse', 'trunk'),
      problem: null,
    });
    for (const name of ['no-such', '--all', 'origin/trunk..HEAD']) {
      const bad = (await (await base(join(tool, 'src'), name)).json()) as HostedBaseResponse;
      expect(bad.commit).toBeNull();
      expect(bad.problem).toMatch(/Not a branch or commit here/);
    }
    expect(await error(await base(broad, 'trunk'), 400)).toMatch(/is not in a git repository/);
  });
});

describe('the tickets offered', () => {
  test('a title from the latest session named after the key; each issue once, in its key form', async () => {
    const now = Date.now();
    const [prj] = db
      .insert(t.projects)
      .values({ id: 'p-prj', name: 'recipebox', createdAt: now, updatedAt: now })
      .returning()
      .all();
    db.insert(t.projects)
      .values({
        id: 'p-alto',
        name: 'alto',
        forge: 'github',
        forgeHost: 'github.com',
        repoPath: 'acme/alto',
        issueKeyPrefix: 'PRJ',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const item = (id: string, key: string, fields: Partial<typeof t.workItems.$inferInsert> = {}) =>
      db
        .insert(t.workItems)
        .values({
          id,
          ref: fields.ref ?? key,
          tracker: 'unknown',
          key,
          createdAt: now,
          updatedAt: now,
          ...fields,
        })
        .run();
    const session = (id: string, projectId: string, name: string | null, updatedAt: number) =>
      db
        .insert(t.sessions)
        .values({ id, name, projectId, host: HOST, status: 'ended', cwd: '/x', updatedAt })
        .run();
    // recipebox: keys only, their titles in the sessions' names.
    item('w-1215', 'PRJ-1215');
    item('w-1501', 'PRJ-1501');
    item('w-77', 'PRJ-77');
    session('r1', 'p-prj', 'PRJ-1215 [Sales] Invoice Settings > Fix the date picker', now - 100);
    session('r2', 'p-prj', 'PRJ-1215 An older name', now - 5000);
    session('r3', 'p-prj', null, now - 50);
    session('r4', 'p-prj', 'PRJ-15010 Not this one', now - 10);
    session('r5', 'p-prj', 'PRJ-77', now - 7000);
    linkSessionWorkItem(db, 'r1', 'w-1215', 'session', true);
    linkSessionWorkItem(db, 'r2', 'w-1215', 'session', true);
    linkSessionWorkItem(db, 'r3', 'w-1501', 'session', true);
    linkSessionWorkItem(db, 'r4', 'w-1501', 'transcript');
    linkSessionWorkItem(db, 'r5', 'w-77', 'session', true);
    // alto: PRJ-1614 is #1614 of its repository, known both ways; #1600 is done.
    const issue = {
      tracker: 'github',
      host: 'github.com',
      scope: 'acme/alto',
      projectId: 'p-alto',
    };
    item('w-prj', 'PRJ-1614', { ...issue, number: 1614 });
    item('w-1614', '#1614', {
      ...issue,
      ref: 'github.com/acme/alto#1614',
      number: 1614,
      title: 'Crash on start',
      state: 'open',
      stateCategory: 'todo',
    });
    item('w-1600', '#1600', {
      ...issue,
      ref: 'github.com/acme/alto#1600',
      number: 1600,
      title: 'Old export',
      state: 'closed',
      stateCategory: 'done',
    });
    session('a1', 'p-alto', 'PRJ-1614 Crash on start', now - 20);
    linkSessionWorkItem(db, 'a1', 'w-prj', 'session', true);

    const tickets = async (project: string) =>
      ((await (await api(`/start/${project}/tickets`)).json()) as HostedTicketsResponse).tickets;
    expect(prj?.id).toBe('p-prj');
    expect(
      (await tickets('p-prj')).map((x) => [x.key, x.title, x.titleFrom, x.stateCategory]),
    ).toEqual([
      ['PRJ-1501', null, null, null],
      ['PRJ-1215', '[Sales] Invoice Settings', 'session', null],
      ['PRJ-77', null, null, null],
    ]);
    expect(
      (await tickets('p-alto')).map((x) => [x.id, x.key, x.title, x.titleFrom, x.stateCategory]),
    ).toEqual([
      ['w-prj', 'PRJ-1614', 'Crash on start', 'tracker', 'todo'],
      ['w-1600', '#1600', 'Old export', 'tracker', 'done'],
    ]);
    expect(await error(await api('/start/nope/tickets'), 404)).toMatch(/No such project/);
  });

  test('a worktree says when a session last ran in it', async () => {
    const tree = join(repo, '.claude/worktrees/prj-1');
    db.insert(t.sessions)
      .values({ id: 'u1', cwd: join(tree, 'web'), host: HOST, status: 'ended', updatedAt: 4242 })
      .run();
    const info = (await (await api(`/start/${projectId}`)).json()) as HostedStartResponse;
    const trees = info.folders[0]?.worktrees ?? [];
    expect(trees.find((w) => w.path === tree)?.usedAt).toBeGreaterThanOrEqual(4242);
    expect(trees.find((w) => w.name === 'from-head')?.usedAt).toBeNull();
  });
});

describe('folders while a path is typed', () => {
  test('directories only, by prefix, hidden ones only when asked, ~ in the home folder', async () => {
    const list = async (path: string) =>
      (await (
        await api(`/folders?path=${encodeURIComponent(path)}`)
      ).json()) as HostedFoldersResponse;
    const all = await list(`${work}/`);
    expect(all.folder).toBe(work);
    expect(all.folders.map((f) => [f.name, f.git])).toEqual([
      ['away', false],
      ['broad', false],
      ['elsewhere', false],
      ['kiosk', true],
      ['kiosk-by-hand', true],
      ['kiosk.git', false],
      ['linked', true],
      ['outer', true],
      ['pusher', true],
    ]);
    expect((await list(join(work, 'KIO'))).folders.map((f) => f.name)).toEqual([
      'kiosk',
      'kiosk-by-hand',
      'kiosk.git',
    ]);
    expect((await list(join(work, '.h'))).folders.map((f) => f.path)).toEqual([
      join(work, '.hidden'),
    ]);
    expect((await list(join(work, 'notes.txt/'))).folders).toEqual([]);
    const home = join(root, 'home');
    for (const dir of ['Work/.config', 'Work/shop', '.cache']) {
      mkdirSync(join(home, dir), { recursive: true });
    }
    expect((await list('~/W')).folders.map((f) => f.path)).toEqual([join(home, 'Work')]);
    // In the home folder itself and its folders, as a shell reads ~/ and ~/x/.
    expect((await list('~/')).folders.map((f) => f.name)).toEqual(['Work']);
    expect((await list('~/Work/')).folders.map((f) => f.name)).toEqual(['shop']);
    expect((await list('~/Work/.')).folders.map((f) => f.path)).toEqual([
      join(home, 'Work/.config'),
    ]);
    expect((await list('~/.')).folders.map((f) => f.name)).toEqual(['.cache']);
    expect(await error(await api('/folders?path=relative/path'), 400)).toMatch(/absolute path/);
  });
});

test('every one of them needs the terminal token', async () => {
  for (const [path, init] of [
    [`/start/${projectId}`, {}],
    [
      '/worktrees',
      { method: 'POST', body: JSON.stringify({ project: projectId, folder: repo, name: 'z' }) },
    ],
    [`/folders?path=${encodeURIComponent(work)}`, {}],
    [`/start/${projectId}/tickets`, {}],
    [`/place?path=${encodeURIComponent(repo)}`, {}],
    [`/base?folder=${encodeURIComponent(repo)}&base=trunk`, {}],
  ] as const) {
    const res = await api(path, init, null);
    expect(res.status).toBe(403);
  }
  expect(() => statSync(join(repo, '.claude/worktrees/z'))).toThrow();
});
