import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  HostedStartFolder,
  HostedStartResponse,
  HostedTicket,
  HostedWorktree,
  ProjectSummary,
  StateCategory,
} from '@shared/types';
import {
  defaultProject,
  defaultWhere,
  findTicket,
  folderProblemShown,
  keyPrefixOf,
  type NewSessionSeed,
  needsPlace,
  newAction,
  orderTickets,
  orderWorktrees,
  projectOfTicket,
  sessionIn,
  sessionToOpen,
  startableProjects,
  type TicketGroup,
  ticketGroups,
  ticketSeed,
  ticketTitle,
  ticketWorktrees,
  trustByDefault,
  typedForNew,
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
    expect(defaultProject({ ...base, seed: { ticket: 'WEB-1638' }, current })).toBeNull();
    expect(defaultProject({ ...base, seed: { ticket: 'WEB-1638', project: 'p-alto' } })).toBe(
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

  test('a ticket sessions only mention: the one project every one of them ran in', () => {
    expect(projectOfTicket(null, [], ['p-prj', null, 'p-prj'])).toBe('p-prj');
    expect(projectOfTicket(null, [null], ['p-prj'])).toBe('p-prj');
    expect(projectOfTicket(null, [], ['p-prj', 'p-work'])).toBeNull();
    // The sessions working on it decide, mentions only when there are none.
    expect(projectOfTicket(null, ['p-alto'], ['p-prj'])).toBe('p-alto');
    expect(projectOfTicket(null, ['p-alto', 'p-work'], ['p-prj'])).toBeNull();
    expect(projectOfTicket('p-atom', [], ['p-prj'])).toBe('p-atom');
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

  test('that session is the one to open (Enter), rather than starting a second there', () => {
    const path = '/Users/me/Work/recipebox/.claude/worktrees/prj-1501';
    const asleep: HostedSession = { ...hosted('asleep', path, 'p-prj', 300), state: 'sleeping' };
    const ended: HostedSession = { ...hosted('ended', path, 'p-prj', 900), state: 'exited' };
    const tree: WhereChoice = {
      kind: 'worktree',
      folder: '/Users/me/Work/recipebox',
      worktree: path,
    };
    expect(sessionToOpen([ended, asleep], tree)?.id).toBe('asleep');
    // A session that has exited is not opened: a new one starts.
    expect(sessionToOpen([ended], tree)).toBeNull();
    // The project's folder, or a new worktree: always a new session.
    expect(
      sessionToOpen([asleep], {
        kind: 'folder',
        folder: '/Users/me/Work/recipebox',
        worktree: null,
      }),
    ).toBeNull();
    expect(sessionToOpen([asleep], { ...tree, kind: 'new', worktree: null })).toBeNull();
    expect(sessionToOpen([asleep], null)).toBeNull();
  });
});

describe('what Enter does on the New tab', () => {
  const path = '/Users/me/Work/recipebox/.claude/worktrees/prj-1501';
  const asleep: HostedSession = { ...hosted('asleep', path, 'p-prj', 300), state: 'sleeping' };
  const tree: WhereChoice = {
    kind: 'worktree',
    folder: '/Users/me/Work/recipebox',
    worktree: path,
  };
  const fresh: WhereChoice = { kind: 'new', folder: '/Users/me/Work/recipebox', worktree: null };
  const folder: WhereChoice = {
    kind: 'folder',
    folder: '/Users/me/Work/recipebox',
    worktree: null,
  };

  test('opens the session the worktree has; starts another there only when asked', () => {
    expect(newAction({ here: asleep, where: tree, another: false, typed: false })).toBe('open');
    expect(newAction({ here: asleep, where: tree, another: true, typed: false })).toBe('another');
    expect(newAction({ here: null, where: tree, another: false, typed: false })).toBe('start');
    expect(newAction({ here: null, where: folder, another: true, typed: true })).toBe('start');
    expect(newAction({ here: null, where: fresh, another: false, typed: false })).toBe(
      'new-worktree',
    );
    expect(newAction({ here: null, where: null, another: false, typed: false })).toBe('start');
  });

  test('a prompt or title typed is never dropped: it starts a session with it', () => {
    expect(newAction({ here: asleep, where: tree, another: false, typed: true })).toBe('another');
    expect(typedForNew('Fix the totals', null, null)).toBe(true);
    expect(typedForNew('  \n', null, null)).toBe(false);
    expect(typedForNew('', 'Receipts, part 2', null)).toBe(true);
    expect(typedForNew('', '   ', null)).toBe(false);
    // A title the dialog was opened with is not one typed.
    expect(typedForNew('', 'PRJ-1501 Receipts', 'PRJ-1501 Receipts')).toBe(false);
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
    // A title that names the key already (taken whole from a session naming two): as it is.
    expect(ticketTitle('PRJ-828', 'PRJ-828 and PRJ-1289 ticket summaries')).toBe(
      'PRJ-828 and PRJ-1289 ticket summaries',
    );
    expect(ticketTitle('PRJ-1289', 'PRJ-828 and PRJ-1289 ticket summaries')).toBe(
      'PRJ-828 and PRJ-1289 ticket summaries',
    );
    expect(ticketTitle('PRJ-82', 'PRJ-828 and PRJ-1289 ticket summaries')).toBe(
      'PRJ-82 PRJ-828 and PRJ-1289 ticket summaries',
    );
    // One line of text that reads as it is written, like a name a person types.
    expect(ticketTitle('#12', ' Invoices\u200b as\r\nCSV\u202e\u0007 ')).toBe(
      '#12 Invoices as CSV',
    );
    expect(Array.from(ticketTitle('#12', 'x'.repeat(400))).length).toBe(204);
  });

  test('the ticket a page names: by its key, or another key of the same issue', () => {
    const entry = (key: string, aliases: string[]): Pick<HostedTicket, 'key' | 'aliases'> => ({
      key,
      aliases,
    });
    const list = [entry('WEB-1614', ['#1614']), entry('#1526', []), entry('PRJ-1501', [])];
    expect(findTicket(list, '#1526')?.key).toBe('#1526');
    expect(findTicket(list, '#1614')?.key).toBe('WEB-1614');
    expect(findTicket(list, 'prj-1501')?.key).toBe('PRJ-1501');
    expect(findTicket(list, '#9')).toBeUndefined();
    expect(findTicket(list, null)).toBeUndefined();
  });

  test('the worktree name’s hint: the project’s key pattern, never a value', () => {
    expect(
      keyPrefixOf([{ key: 'PRJ-1' }, { key: '#12' }, { key: 'PRJ-2' }, { key: 'OPS-3' }]),
    ).toBe('PRJ');
    expect(keyPrefixOf([{ key: '#12' }])).toBeNull();
    expect(keyPrefixOf([])).toBeNull();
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

  test('what a ticket’s or work item’s page opens the dialog with', () => {
    expect(ticketSeed('PRJ-7', null, 'p-prj')).toEqual<NewSessionSeed>({
      project: 'p-prj',
      ticket: 'PRJ-7',
    });
    // A work item known by its number: the ticket all the same, its title with it.
    expect(
      ticketSeed('#1526', 'infra(mail): retry bounced sends', 'p-alto'),
    ).toEqual<NewSessionSeed>({
      project: 'p-alto',
      ticket: '#1526',
      ticketTitle: 'infra(mail): retry bounced sends',
    });
    expect(ticketSeed('#12', null, null)).toEqual<NewSessionSeed>({ ticket: '#12' });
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

describe('the folder field’s error', () => {
  const said = (over: Partial<Parameters<typeof folderProblemShown>[0]>) =>
    folderProblemShown({
      problem: 'No such folder: /Users/me/Work/vit',
      typed: '~/Work/vit',
      offered: 0,
      paused: true,
      left: false,
      ...over,
    });

  test('not while the folders offered go on from what is typed, nor while typing goes on', () => {
    // ~/Work/vit on its way to ~/Work/vitrine.
    expect(said({ offered: 2 })).toBe(false);
    expect(said({ offered: null })).toBe(false);
    expect(said({ paused: false })).toBe(false);
    expect(said({})).toBe(true);
  });

  test('once the field is left; never without a problem or anything typed', () => {
    expect(said({ offered: 2, paused: false, left: true })).toBe(true);
    expect(said({ problem: null, left: true })).toBe(false);
    expect(said({ typed: '  ', left: true })).toBe(false);
  });
});

describe('trusting the folder', () => {
  test('ticked inside a known project’s folder, not elsewhere', () => {
    expect(trustByDefault('/Users/me/Work/alto/web', [alto], HOST)).toBe(true);
    expect(trustByDefault('/Users/me/Downloads/x', [alto], HOST)).toBe(false);
    expect(trustByDefault(null, [alto], HOST)).toBe(false);
  });
});

describe('the folder to start in', () => {
  test('is lacking until a project is chosen or a path is typed', () => {
    expect(needsPlace('project', false, '')).toBe(true);
    expect(needsPlace('project', true, '')).toBe(false);
    expect(needsPlace('other', false, '  ')).toBe(true);
    expect(needsPlace('other', false, '~/Projects/shop')).toBe(false);
  });

  test('is not what a clone or the Resume list waits for', () => {
    expect(needsPlace('github', false, '')).toBe(false);
    expect(needsPlace('all', false, '')).toBe(false);
  });
});
