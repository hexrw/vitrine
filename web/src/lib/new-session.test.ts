import { describe, expect, test } from 'bun:test';
import type {
  ActivityBrief,
  HostedSession,
  HostedStartFolder,
  HostedStartResponse,
  HostedTicket,
  HostedWorktree,
  ProjectSummary,
  SessionCard,
  StateCategory,
} from '@shared/types';
import {
  defaultProject,
  defaultWhere,
  findTicket,
  folderProblemShown,
  keyPrefixOf,
  lastWorked,
  type NewSessionSeed,
  newAction,
  orderTickets,
  orderWorktrees,
  projectOfTicket,
  resumable,
  resumeTitle,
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
  });

  test('the ticket a page names: by its key, or another key of the same issue', () => {
    const entry = (key: string, aliases: string[]): Pick<HostedTicket, 'key' | 'aliases'> => ({
      key,
      aliases,
    });
    const list = [entry('PRJ-1614', ['#1614']), entry('#1526', []), entry('PRJ-1501', [])];
    expect(findTicket(list, '#1526')?.key).toBe('#1526');
    expect(findTicket(list, '#1614')?.key).toBe('PRJ-1614');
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
    // A person typed in it, unless a test says otherwise.
    activity: brief(1),
    ...fields,
  });
  const brief = (
    prompts: number,
    firstPrompt: string | null = null,
    lastMessageAt: number | null = null,
  ): ActivityBrief => ({
    firstPrompt,
    prUrl: null,
    branch: null,
    prompts,
    commits: 0,
    files: 0,
    lastMessageAt,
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

  test('not archived, and only those the server says still have their folder', () => {
    const sessions = [
      card('kept', { updatedAt: 300 }),
      card('archived', { updatedAt: 200, archived: true }),
      card('tmp', { updatedAt: 100, cwd: '/private/tmp/omb-claude-x1' }),
    ];
    expect(resumable(sessions, [], HOST, null).map((s) => s.id)).toEqual(['kept', 'tmp']);
    expect(
      resumable(sessions, [], HOST, null, new Set(['kept', 'archived'])).map((s) => s.id),
    ).toEqual(['kept']);
  });

  test('only those a person typed in: none typed, or not known, is left out', () => {
    const sessions = [
      card('typed', { updatedAt: 100, activity: brief(2, 'Fix the export') }),
      // Lived 19 seconds, nobody typed: its end is the latest update of all.
      card('quiet', { updatedAt: 900, activity: brief(0) }),
      card('unread', { updatedAt: 800, activity: null }),
      card('old-fixture', { updatedAt: 700, activity: undefined }),
    ];
    expect(resumable(sessions, [], HOST, null).map((s) => s.id)).toEqual(['typed']);
  });

  test('the latest real work first: its last message or item, not a late update', () => {
    const sessions = [
      // Closed long after its last turn: the close is no work.
      card('closed-late', { updatedAt: 900, activity: brief(3, null, 100) }),
      card('worked-late', { updatedAt: 500, activity: brief(2, null, 400) }),
      card('published', { updatedAt: 300, lastItemAt: 450, activity: brief(1, null, 200) }),
      // Nothing said yet: its update is all there is.
      card('unanswered', { updatedAt: 150 }),
    ];
    expect(resumable(sessions, [], HOST, null).map((s) => s.id)).toEqual([
      'published',
      'worked-late',
      'unanswered',
      'closed-late',
    ]);
    expect(lastWorked(sessions[0] as SessionCard)).toBe(100);
    expect(lastWorked(sessions[3] as SessionCard)).toBe(150);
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

  test('a name that is only its folder’s is no title: the start of its first prompt is', () => {
    const prompt =
      'Look into why the nightly export to the partner portal stops after the first page of results and fix it';
    const named = card('a', {
      updatedAt: 0,
      name: 'recipebox-cc',
      cwd: '/Users/me/Work/recipebox-cc',
      activity: brief(3, prompt),
    });
    expect(resumeTitle(named)).toBe(
      'Look into why the nightly export to the partner portal stops after the first…',
    );
    expect(resumeTitle({ ...named, activity: null })).toBe('recipebox-cc');
    // Only its ticket's key, in its ticket's worktree: nothing to repeat beside the ticket.
    const keyOnly = card('k', {
      updatedAt: 0,
      name: 'PRJ-1302',
      ticket: 'PRJ-1302',
      cwd: '/Users/me/Work/recipebox/.claude/worktrees/prj-1302',
    });
    expect(resumeTitle(keyOnly)).toBe('');
    expect(resumeTitle({ ...keyOnly, activity: brief(1, 'Fix the export') })).toBe(
      'Fix the export',
    );
    expect(ticketTitle('PRJ-1302', resumeTitle(keyOnly))).toBe('PRJ-1302');
  });

  test('a name that is its folder’s plus a short generated suffix is no title either', () => {
    const prompt = 'Fix the coupon rounding on the checkout page';
    const named = (name: string, cwd: string) =>
      resumeTitle(card('a', { updatedAt: 0, name, cwd, activity: brief(2, prompt) }));
    for (const name of [
      'recipebox-cc',
      'recipebox-20',
      'recipebox-d4',
      'Recipebox',
      'recipebox_3',
    ]) {
      expect(named(name, '/Users/me/Work/recipebox')).toBe(prompt);
    }
    expect(named('work-6d', '/Users/me/Work')).toBe(prompt);
    expect(named('notes-01', '/Users/me/Work/notes')).toBe(prompt);
    expect(named('acme', '/Users/me/Work/acme')).toBe(prompt);
    // Readable names stay, those that start with the folder's too.
    expect(named('recipebox invoices export', '/Users/me/Work/recipebox')).toBe(
      'recipebox invoices export',
    );
    expect(named('recipebox-api', '/Users/me/Work/recipebox')).toBe('recipebox-api');
    expect(named('Receipts', '/Users/me/Work/recipebox')).toBe('Receipts');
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
