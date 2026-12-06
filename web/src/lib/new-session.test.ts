import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  HostedStartFolder,
  HostedStartResponse,
  ProjectSummary,
  StateCategory,
} from '@shared/types';
import {
  defaultProject,
  defaultWhere,
  orderTickets,
  startableProjects,
  ticketSessionSearch,
  ticketTitle,
  trustByDefault,
  typedTicketKey,
  type WhereChoice,
  worktreeNameOf,
  worktreeNameProblem,
} from './new-session';

const HOST = 'mac';

function project(
  id: string,
  name: string,
  roots: { path: string; worktree?: boolean; host?: string }[],
  lastActiveAt: number | null,
): ProjectSummary {
  return {
    id,
    name,
    forge: null,
    forgeHost: null,
    repoPath: null,
    remoteUrl: null,
    roots: roots.map((r) => ({
      host: r.host ?? HOST,
      path: r.path,
      worktree: r.worktree ?? false,
    })),
    createdAt: 0,
    updatedAt: 0,
    sessions: 0,
    liveSessions: 0,
    workItems: 0,
    pullRequests: 0,
    lastActiveAt,
  };
}

function hosted(
  id: string,
  cwd: string,
  projectId: string | null,
  activeAt: number,
): HostedSession {
  return {
    id,
    title: null,
    cwd,
    claudeSessionId: null,
    backing: 'terminal',
    state: 'running',
    position: 0,
    origin: 'new',
    originRef: null,
    pid: null,
    exitCode: null,
    cols: null,
    rows: null,
    createdAt: 0,
    updatedAt: 0,
    startedAt: null,
    exitedAt: null,
    lastAttachedAt: null,
    status: null,
    waitingFor: null,
    viewers: 0,
    project: projectId
      ? { id: projectId, name: projectId, forge: null, forgeHost: null, repoPath: null }
      : null,
    activeAt,
  };
}

const prj = project(
  'p-prj',
  'recipebox',
  [
    { path: '/Users/me/Work/recipebox' },
    { path: '/Users/me/Work/recipebox/.claude/worktrees/prj-1501', worktree: true },
  ],
  100,
);
const alto = project('p-alto', 'alto', [{ path: '/Users/me/Work/alto' }], 300);
const atom = project('p-atom', 'atom', [{ path: '/Users/me/Work/atom' }], 200);
const away = project('p-away', 'away', [{ path: '/home/other/away', host: 'linux' }], 900);

describe('the projects offered', () => {
  test('those with a folder on this machine, the most recently used first', () => {
    // recipebox's sessions here ran last, though the board saw alto later.
    const order = startableProjects(
      [prj, alto, atom, away],
      [hosted('h1', '/Users/me/Work/recipebox', 'p-prj', 500)],
      HOST,
    );
    expect(order.map((p) => p.id)).toEqual(['p-prj', 'p-alto', 'p-atom']);
  });
});

describe('the project it opens on', () => {
  const projects = [alto, atom, prj];
  const base = { current: null, filterKeys: [], projects, host: HOST };

  test('the one it was opened for, when it can start here', () => {
    expect(defaultProject({ ...base, seed: { project: 'p-atom' } })).toBe('p-atom');
    expect(defaultProject({ ...base, seed: { project: 'p-away' } })).toBeNull();
  });

  test('the one holding the folder it was opened with, a worktree too', () => {
    const seed = { folder: '/Users/me/Work/recipebox/.claude/worktrees/prj-1501' };
    expect(defaultProject({ ...base, seed })).toBe('p-prj');
    expect(defaultProject({ ...base, seed: { folder: '/tmp/scratch' } })).toBeNull();
  });

  test('else the open session’s, else the one project filtered to, else the latest', () => {
    const current = hosted('h1', '/Users/me/Work/atom', 'p-atom', 0);
    expect(defaultProject({ ...base, seed: {}, current })).toBe('p-atom');
    expect(defaultProject({ ...base, seed: {}, filterKeys: ['p:p-prj'] })).toBe('p-prj');
    expect(defaultProject({ ...base, seed: {}, filterKeys: ['p:p-prj', 'p:p-atom'] })).toBe(
      'p-alto',
    );
    expect(defaultProject({ ...base, seed: {}, filterKeys: ['f:notes'] })).toBe('p-alto');
    expect(defaultProject({ ...base, seed: {} })).toBe('p-alto');
  });
});

describe('where it runs at first', () => {
  const checkout: HostedStartFolder = {
    path: '/Users/me/Work/recipebox',
    git: true,
    base: 'origin/main',
    worktrees: [
      {
        path: '/Users/me/Work/recipebox/.claude/worktrees/prj-1501',
        name: 'prj-1501',
        branch: 'worktree-prj-1501',
        claude: true,
      },
    ],
  };
  const info = (
    where: HostedStartResponse['where'],
    folders = [checkout],
  ): HostedStartResponse => ({
    project: { id: 'p-prj', name: 'recipebox', forge: null, forgeHost: null, repoPath: null },
    folders,
    where,
    recentPrompts: [],
  });

  test('a new worktree where the project’s sessions run in worktrees, else its folder', () => {
    expect(defaultWhere(info('new-worktree'), null)).toEqual<WhereChoice>({
      kind: 'new',
      folder: '/Users/me/Work/recipebox',
      worktree: null,
    });
    expect(defaultWhere(info('folder'), null)).toEqual<WhereChoice>({
      kind: 'folder',
      folder: '/Users/me/Work/recipebox',
      worktree: null,
    });
    const plain = { ...checkout, git: false, base: null, worktrees: [] };
    expect(defaultWhere(info('new-worktree', [plain]), null).kind).toBe('folder');
    expect(defaultWhere(info('folder', []), null)).toEqual<WhereChoice>({
      kind: 'folder',
      folder: null,
      worktree: null,
    });
  });

  test('the worktree or folder of the session it was opened from', () => {
    const tree = '/Users/me/Work/recipebox/.claude/worktrees/prj-1501';
    expect(defaultWhere(info('folder'), `${tree}/web`)).toEqual<WhereChoice>({
      kind: 'worktree',
      folder: '/Users/me/Work/recipebox',
      worktree: tree,
    });
    expect(defaultWhere(info('new-worktree'), '/Users/me/Work/recipebox')).toEqual<WhereChoice>({
      kind: 'folder',
      folder: '/Users/me/Work/recipebox',
      worktree: null,
    });
  });
});

describe('what a ticket gives', () => {
  test('the title "KEY Title", or the key alone', () => {
    expect(ticketTitle('PRJ-1215', '[Sales] Invoice Settings')).toBe(
      'PRJ-1215 [Sales] Invoice Settings',
    );
    expect(ticketTitle('PRJ-1215', '  ')).toBe('PRJ-1215');
    expect(ticketTitle('PRJ-1215', null)).toBe('PRJ-1215');
  });

  test('the worktree name: its key in lower case', () => {
    expect(worktreeNameOf('PRJ-1501')).toBe('prj-1501');
    expect(worktreeNameOf('#123')).toBe('123');
    expect(worktreeNameOf('ENG 42/x')).toBe('eng-42-x');
  });

  test('a key typed is taken in capitals; words are not a key', () => {
    expect(typedTicketKey(' prj-1501 ')).toBe('PRJ-1501');
    expect(typedTicketKey('contract changes')).toBeNull();
    expect(typedTicketKey('PRJ-')).toBeNull();
  });

  test('open tickets first, each part in its order', () => {
    const items: { key: string; stateCategory: StateCategory | null }[] = [
      { key: 'A-1', stateCategory: 'done' },
      { key: 'A-2', stateCategory: 'in_progress' },
      { key: 'A-3', stateCategory: null },
      { key: 'A-4', stateCategory: 'done' },
      { key: 'A-5', stateCategory: 'todo' },
    ];
    expect(orderTickets(items).map((t) => t.key)).toEqual(['A-2', 'A-3', 'A-5', 'A-1', 'A-4']);
  });

  test('the dialog’s address from a ticket page', () => {
    expect(ticketSessionSearch('PRJ-7', 'Fix', 'p-prj')).toEqual({
      new: true,
      project: 'p-prj',
      ticket: 'PRJ-7',
    });
    expect(ticketSessionSearch('#12', 'Crash on start', null)).toEqual({
      new: true,
      title: '#12 Crash on start',
    });
  });
});

describe('worktree names, as the server takes them', () => {
  test('refused: empty, separators, leading dash or dot, other characters, taken', () => {
    expect(worktreeNameProblem('prj-1501')).toBeNull();
    expect(worktreeNameProblem('feature_2.1')).toBeNull();
    for (const name of [
      '',
      'a/b',
      'a\\b',
      '-x',
      '.x',
      'two words',
      'a..b',
      'x.lock',
      'x'.repeat(65),
    ]) {
      expect(worktreeNameProblem(name)).not.toBeNull();
    }
    expect(worktreeNameProblem('prj-1', ['prj-1'])).toMatch(/already exists/);
  });
});

describe('trusting the folder', () => {
  test('ticked inside a known project’s folder, not elsewhere', () => {
    expect(trustByDefault('/Users/me/Work/alto/web', [alto], HOST)).toBe(true);
    expect(trustByDefault('/Users/me/Downloads/x', [alto], HOST)).toBe(false);
    expect(trustByDefault(null, [alto], HOST)).toBe(false);
  });
});
