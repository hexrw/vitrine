// The New session dialog's endpoints (src/core/start.ts through src/server/terminals.ts): a
// project's folders, worktrees, default base, usual place and recent first prompts; a new worktree
// made as `claude --worktree <name>` makes one, in a repository whose origin is a bare repository
// here, and every refusal; folders offered while a path is typed. All behind the terminals' checks.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import { projectForFolder } from '../src/core/projects.ts';
import * as t from '../src/core/schema.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import type {
  HostedFoldersResponse,
  HostedStartResponse,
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

  test('only in a main checkout of the named project, from a real commit', async () => {
    // A folder outside every project.
    expect(
      await error(await makeWorktree({ project: projectId, folder: other, name: 'x1' }), 400),
    ).toMatch(/is not a folder of the project/);
    // A file.
    expect(
      await error(
        await makeWorktree({ project: projectId, folder: join(work, 'notes.txt'), name: 'x2' }),
        400,
      ),
    ).toMatch(/is not a folder of the project/);
    // One of its worktrees rather than its checkout.
    expect(
      await error(
        await makeWorktree({
          project: projectId,
          folder: join(repo, '.claude/worktrees/prj-1'),
          name: 'x3',
        }),
        400,
      ),
    ).toMatch(/is not a folder of the project/);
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
      ['elsewhere', false],
      ['kiosk', true],
      ['kiosk-by-hand', true],
      ['kiosk.git', false],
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
    mkdirSync(join(root, 'home', 'Work'), { recursive: true });
    expect((await list('~/W')).folders.map((f) => f.path)).toEqual([join(root, 'home', 'Work')]);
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
  ] as const) {
    const res = await api(path, init, null);
    expect(res.status).toBe(403);
  }
  expect(() => statSync(join(repo, '.claude/worktrees/z'))).toThrow();
});
