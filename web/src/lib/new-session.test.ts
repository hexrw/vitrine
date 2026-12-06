import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  HostedStartFolder,
  HostedStartResponse,
  HostedWorktree,
  ProjectSummary,
  SessionCard,
  StateCategory,
} from '@shared/types';
import {
  defaultProject,
  defaultWhere,
  orderTickets,
  orderWorktrees,
  projectOfTicket,
  resumable,
  resumeTitle,
  sessionIn,
  startableProjects,
  type TicketGroup,
  ticketGroups,
  ticketSessionSearch,
  ticketTitle,
  ticketWorktrees,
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

  test('a ticket whose project is not known: none, never a guess', () => {
    const current = hosted('h1', '/Users/me/Work/atom', 'p-atom', 0);
    expect(defaultProject({ ...base, seed: { ticket: 'PRJ-1638' }, current })).toBeNull();
    expect(defaultProject({ ...base, seed: { ticket: 'PRJ-1638', project: 'p-alto' } })).toBe(
      'p-alto',
    );
  });

  test('a ticket’s own project, else the one its sessions ran in, else none', () => {
    // The work item's project wins over where its sessions happened to run (a broad folder).
    expect(projectOfTicket('p-alto', ['p-work', 'p-work'])).toBe('p-alto');
    expect(projectOfTicket(null, ['p-prj', null, 'p-prj'])).toBe('p-prj');
    expect(projectOfTicket(null, ['p-prj', 'p-work'])).toBeNull();
    expect(projectOfTicket(undefined, [])).toBeNull();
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

const tree = (
  name: string,
  branch: string | null,
  usedAt: number | null = null,
  root = '/Users/me/Work/recipebox',
): HostedWorktree => ({
  path: `${root}/.claude/worktrees/${name}`,
  name,
  branch,
  claude: true,
  usedAt,
});

describe('the worktree a ticket already has', () => {
  const trees = [
    tree('agent-a5007411aae5fb55b', 'worktree-agent-a5007411aae5fb55b', 900),
    tree('prj-1501-fix', 'worktree-prj-1501-fix', 500),
    tree('prj-1501', 'worktree-prj-1501', 100),
    tree('prj-15010', 'worktree-prj-15010', 950),
    tree('deals', 'feature/PRJ-1501-contract', 700),
    tree('other', 'feature/prj-15012', 800),
  ];

  test('by its name, then a name from it, then a branch naming its key', () => {
    expect(ticketWorktrees('PRJ-1501', trees).map((w) => w.name)).toEqual([
      'prj-1501',
      'prj-1501-fix',
      'deals',
    ]);
    expect(ticketWorktrees('PRJ-9', trees)).toEqual([]);
  });

  test('is where the session runs at first, unless a folder was given', () => {
    const folder: HostedStartFolder = {
      path: '/Users/me/Work/recipebox',
      git: true,
      base: 'origin/main',
      worktrees: trees,
    };
    const info = { folders: [folder], where: 'new-worktree' as const };
    expect(defaultWhere(info, null, 'PRJ-1501')).toEqual<WhereChoice>({
      kind: 'worktree',
      folder: folder.path,
      worktree: '/Users/me/Work/recipebox/.claude/worktrees/prj-1501',
    });
    expect(defaultWhere(info, null, 'PRJ-2').kind).toBe('new');
    expect(defaultWhere(info, folder.path, 'PRJ-1501').kind).toBe('folder');
  });

  test('a session running or sleeping there is offered instead', () => {
    const at = (state: HostedSession['state'], cwd: string, activeAt: number) => ({
      ...hosted(`${state}-${activeAt}`, cwd, 'p-prj', activeAt),
      state,
    });
    const path = '/Users/me/Work/recipebox/.claude/worktrees/prj-1501';
    const list = [
      at('exited', path, 900),
      at('sleeping', `${path}/web`, 300),
      at('running', path, 200),
      at('running', `${path}-fix`, 999),
    ];
    expect(sessionIn(list, path)?.id).toBe('sleeping-300');
    expect(sessionIn(list, '/Users/me/Work/recipebox/.claude/worktrees/deals')).toBeNull();
    expect(sessionIn(list, null)).toBeNull();
  });
});

describe('the existing worktrees listed', () => {
  test('the most recently used first, those never used by name, subagents’ apart and last', () => {
    const { mine, agents } = orderWorktrees([
      tree('agent-a5007411aae5fb55b', null, 900),
      tree('zeta', null),
      tree('alpha', null),
      tree('prj-1501', null, 100),
      tree('prj-1215', null, 400),
      tree('agent-b12345', null, null),
    ]);
    expect(mine.map((w) => w.name)).toEqual(['prj-1215', 'prj-1501', 'alpha', 'zeta']);
    expect(agents.map((w) => w.name)).toEqual(['agent-a5007411aae5fb55b', 'agent-b12345']);
    // agent-like names that are not a subagent's stay with the rest.
    expect(orderWorktrees([tree('agent-smith', null)]).mine).toHaveLength(1);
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

  test('in parts where states are known, else one plain list', () => {
    const items: { key: string; stateCategory: StateCategory | null }[] = [
      { key: 'A-1', stateCategory: 'done' },
      { key: 'A-2', stateCategory: null },
      { key: 'A-3', stateCategory: 'in_progress' },
      { key: 'A-4', stateCategory: 'todo' },
    ];
    const parts = (list: typeof items) =>
      ticketGroups(list).map((g): [TicketGroup, string[]] => [
        g.group,
        g.tickets.map((t) => t.key),
      ]);
    expect(parts(items)).toEqual([
      ['open', ['A-3', 'A-4']],
      ['unknown', ['A-2']],
      ['done', ['A-1']],
    ]);
    // recipebox: no state known, so none is called open.
    const bare = [
      { key: 'PRJ-2', stateCategory: null },
      { key: 'PRJ-1', stateCategory: null },
    ];
    expect(parts(bare)).toEqual([[null, ['PRJ-2', 'PRJ-1']]]);
    expect(ticketGroups([])).toEqual([]);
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

describe('the sessions offered to resume', () => {
  const card = (
    id: string,
    fields: Partial<SessionCard> & Pick<SessionCard, 'updatedAt'>,
  ): SessionCard => ({
    id,
    name: null,
    cwd: '/Users/me/Work/alto',
    project: 'alto',
    projectId: 'p-alto',
    ticket: null,
    status: 'ended',
    waitingFor: null,
    host: HOST,
    branch: null,
    prUrl: null,
    summary: null,
    startedAt: null,
    endedAt: null,
    archived: false,
    counts: {},
    lastItemAt: 0,
    covers: [],
    ...fields,
  });
  const brief = (prompts: number, firstPrompt: string | null = null) => ({
    firstPrompt,
    prUrl: null,
    branch: null,
    prompts,
    commits: 0,
    files: 0,
    lastMessageAt: null,
  });

  test('ended here, not in Vitrine already, the dialog’s project first, the latest first', () => {
    const sessions = [
      card('a', { updatedAt: 100 }),
      card('b', { updatedAt: 300, projectId: 'p-prj', project: 'recipebox' }),
      card('c', { updatedAt: 200 }),
      card('running', { updatedAt: 999, status: 'busy' }),
      card('hosted', { updatedAt: 998 }),
      card('away', { updatedAt: 997, host: 'linux' }),
      card('subagent', {
        updatedAt: 996,
        cwd: '/Users/me/Work/alto/.claude/worktrees/agent-a5007411aae5fb55b',
      }),
      card('machine', { updatedAt: 995, activity: brief(0) }),
      card('nowhere', { updatedAt: 994, cwd: null }),
    ];
    const inVitrine = [{ claudeSessionId: 'hosted' }];
    expect(resumable(sessions, inVitrine, HOST, 'p-alto').map((s) => s.id)).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(resumable(sessions, inVitrine, HOST, null).map((s) => s.id)).toEqual(['b', 'c', 'a']);
  });

  test('titled by name (its ticket apart), else summary, else first prompt, else folder', () => {
    expect(
      resumeTitle(
        card('a', { updatedAt: 0, name: 'PRJ-1215 [Sales] Changes', ticket: 'PRJ-1215' }),
      ),
    ).toBe('[Sales] Changes');
    expect(resumeTitle(card('a', { updatedAt: 0, summary: 'Invoices as CSV' }))).toBe(
      'Invoices as CSV',
    );
    expect(
      resumeTitle(card('a', { updatedAt: 0, activity: brief(2, 'Fix the  cart total') })),
    ).toBe('Fix the cart total');
    expect(resumeTitle(card('abcdef123', { updatedAt: 0 }))).toBe('alto');
  });
});

describe('trusting the folder', () => {
  test('ticked inside a known project’s folder, not elsewhere', () => {
    expect(trustByDefault('/Users/me/Work/alto/web', [alto], HOST)).toBe(true);
    expect(trustByDefault('/Users/me/Downloads/x', [alto], HOST)).toBe(false);
    expect(trustByDefault(null, [alto], HOST)).toBe(false);
  });
});
