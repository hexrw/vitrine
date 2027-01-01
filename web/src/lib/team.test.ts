import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  HostedSessionsResponse,
  HostedTeam,
  ProjectRef,
  SessionGroup,
  TeamBrief,
} from '@shared/types';
import { LIST_VIEW_KEY, listShown, switcherSections } from './session-switcher';
import {
  blockedWords,
  canWrite,
  chipWords,
  dropTeam,
  hasTeamHeadings,
  headWords,
  leaving,
  type TeamHead,
  teamChoices,
  teamFacts,
  teamFilter,
  teamKey,
  teamMark,
  teammates,
  teamOfKey,
  teamSeed,
  teamWork,
  wereIn,
  withMembers,
  withoutTeam,
  workingWords,
} from './team';
import {
  DEFAULT_VIEW,
  GROUPINGS,
  groupSessions,
  hasFilters,
  NO_FILTERS,
  NO_TEAM,
  ORDERINGS,
  parseView,
  type StateKey,
  sortSessions,
  staysPut,
  type TerminalView,
  teamChoicesOf,
  viewWord,
  visibleIds,
} from './terminal-list';

const LABEL: Record<StateKey, string> = {
  needs: 'Asking now',
  working: 'Working',
  idle: 'Idle',
  elsewhere: 'Running elsewhere',
  sleeping: 'Sleeping',
};

const project = (id: string, name: string): ProjectRef => ({
  id,
  name,
  forge: null,
  forgeHost: null,
  repoPath: null,
});
const SHOP = project('p-shop', 'shop');
const CATALOG = project('p-catalog', 'catalog');

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: `/Users/me/Work/${id}`,
  claudeSessionId: null,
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
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  dialog: null,
  project: null,
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
  ...over,
});

const brief = (id: string, over: Partial<TeamBrief> = {}): TeamBrief => ({
  id,
  name: id,
  goal: null,
  icon: null,
  madeBy: 'owner',
  leadId: null,
  members: 0,
  position: 0,
  createdAt: 1,
  ...over,
});

const inTeam = (id: string, over: Partial<HostedTeam> = {}): HostedTeam => ({
  id,
  role: 'member',
  word: null,
  said: null,
  ...over,
});

const ids = (list: readonly { id: string }[]) => list.map((s) => s.id);
const shape = (groups: ReturnType<typeof listShown>['groups']) =>
  groups.map((g) => [g.key, g.label, ids(g.sessions)]);

const show = (
  sessions: readonly HostedSession[],
  teams: readonly TeamBrief[] | undefined,
  view: Partial<TerminalView> = {},
  sessionGroups?: readonly SessionGroup[],
) =>
  listShown({
    sessions,
    teams,
    sessionGroups,
    view: { ...DEFAULT_VIEW, ...view },
    stateLabel: LABEL,
    now: 1000,
  });

const LIST = [
  hosted('coupon', { project: SHOP, activeAt: 50 }),
  hosted('search', { project: CATALOG, state: 'running', status: 'idle', activeAt: 40 }),
  hosted('cart', { project: SHOP, state: 'running', status: 'busy', activeAt: 30 }),
  hosted('notes', { state: 'running', status: 'waiting', activeAt: 10 }),
];

const TEAMS = [
  brief('checkout', { name: 'Checkout', members: 3, position: 1, leadId: 'cart' }),
  brief('pages', { name: 'Pages', members: 1, position: 0, leadId: 'search' }),
];

const TEAMED = [
  hosted('coupon', { project: SHOP, activeAt: 50, team: inTeam('checkout') }),
  hosted('search', {
    project: CATALOG,
    state: 'running',
    status: 'idle',
    activeAt: 40,
    team: inTeam('pages', { role: 'lead' }),
  }),
  hosted('cart', {
    project: SHOP,
    state: 'running',
    status: 'busy',
    activeAt: 30,
    team: inTeam('checkout', { role: 'lead' }),
  }),
  hosted('notes', {
    state: 'running',
    status: 'waiting',
    activeAt: 10,
    team: inTeam('checkout', { word: 'blocked', said: 'no key for the sandbox' }),
  }),
  hosted('menu', { project: SHOP, activeAt: 5 }),
];

describe('the list with teams', () => {
  test('without a team the list is the list as before, in every grouping and order', () => {
    const groups: SessionGroup[] = [
      {
        id: 'g1',
        projectKey: 'p:p-shop',
        name: 'Later',
        parentId: null,
        position: 0,
        createdAt: 1,
      },
    ];
    for (const group of GROUPINGS) {
      for (const order of ORDERINGS) {
        const view: TerminalView = { ...DEFAULT_VIEW, group, order, collapsed: ['p:p-shop'] };
        const sorted = sortSessions(LIST, order, 1000);
        const before = groupSessions(sorted, group, order, view.collapsed, LABEL);
        expect(show(LIST, undefined, view).groups).toEqual(before);
        expect(show(LIST, [], view).groups).toEqual(before);
        expect(show(LIST, [], view, groups)).toEqual(show(LIST, undefined, view, groups));
      }
    }
    // Nor is anything of teams remembered.
    expect(viewWord(DEFAULT_VIEW)).not.toContain('team');
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
  });

  test('what needs the owner first, then the teams in their order, then the projects', () => {
    const { groups } = show(TEAMED, TEAMS);
    expect(shape(groups)).toEqual([
      ['needs', 'Needs you', ['notes']],
      ['team:pages', 'Pages', ['search']],
      // Its lead first, though the other did something later.
      ['team:checkout', 'Checkout', ['cart', 'coupon']],
      ['p:p-shop', 'shop', ['menu']],
    ]);
    // The heading counts the member that stands under Needs you too.
    expect(groups[2]?.team).toEqual({
      brief: TEAMS[0] as TeamBrief,
      shown: 3,
      working: 1,
      blocked: 1,
    });
    // Every session once.
    expect(groups.flatMap((g) => ids(g.sessions)).toSorted()).toEqual(ids(TEAMED).toSorted());
  });

  test('not grouped otherwise, those in no team have a heading of their own', () => {
    const { groups } = show(TEAMED, TEAMS, { group: 'none' });
    expect(shape(groups)).toEqual([
      ['needs', 'Needs you', ['notes']],
      ['team:pages', 'Pages', ['search']],
      ['team:checkout', 'Checkout', ['cart', 'coupon']],
      ['all', 'In no team', ['menu']],
    ]);
  });

  test('a team just made waits for sessions; one with every session archived or filtered out goes', () => {
    const empty = brief('new', { name: 'New', position: 9 });
    const archived = brief('old', { name: 'Old', members: 1 });
    const sessions = [
      hosted('menu', { project: SHOP }),
      hosted('gone', { archivedAt: 5, team: inTeam('old') }),
    ];
    expect(shape(show(sessions, [empty, archived]).groups)).toEqual([
      ['team:new', 'New', []],
      ['p:p-shop', 'shop', ['menu']],
    ]);
    const filters = { ...DEFAULT_VIEW.filters, query: 'menu' };
    expect(shape(show(sessions, [empty, archived], { filters }).groups)).toEqual([
      ['p:p-shop', 'shop', ['menu']],
    ]);
  });

  test('a team folds as any heading, and the keys pass it by', () => {
    const { groups } = show(TEAMED, TEAMS, { collapsed: [teamKey('checkout')] });
    expect(groups.find((g) => g.key === 'team:checkout')?.collapsed).toBe(true);
    expect(visibleIds(groups)).toEqual(['notes', 'search', 'menu']);
    expect(teamOfKey('team:checkout')).toBe('checkout');
    expect(teamOfKey('p:p-shop')).toBeNull();
  });

  test('Teams first off: the sessions stand under their projects, and it is remembered', () => {
    const view = { ...DEFAULT_VIEW, teamsFirst: false as const };
    expect(show(TEAMED, TEAMS, view).groups).toEqual(show(TEAMED, undefined).groups);
    expect(parseView(viewWord(view))).toEqual(view);
    expect(parseView('{"teamsFirst":true}').teamsFirst).toBeUndefined();
  });

  test('the filter: one team, or in no team', () => {
    const only = (team: string) => ({ filters: { ...DEFAULT_VIEW.filters, team } });
    expect(ids(show(TEAMED, TEAMS, only('checkout')).sorted).toSorted()).toEqual([
      'cart',
      'coupon',
      'notes',
    ]);
    expect(ids(show(TEAMED, TEAMS, only(NO_TEAM)).sorted)).toEqual(['menu']);
    expect(hasFilters({ ...DEFAULT_VIEW.filters, team: NO_TEAM })).toBe(true);
    const view = { ...DEFAULT_VIEW, ...only('checkout') };
    expect(parseView(viewWord(view))).toEqual(view);
    expect(parseView('{"filters":{"team":7}}').filters.team).toBeUndefined();
  });

  test('what the Filters menu offers: none, then each team, archived sessions not counted', () => {
    const shelved = hosted('old', { archivedAt: 5, team: inTeam('pages') });
    expect(teamChoicesOf([...TEAMED, shelved], TEAMS)).toEqual([
      { key: NO_TEAM, label: 'In no team', count: 1 },
      { key: 'pages', label: 'Pages', count: 1 },
      { key: 'checkout', label: 'Checkout', count: 3 },
    ]);
    // Clear filters takes the team off with the rest.
    expect(hasFilters({ ...DEFAULT_VIEW.filters, team: NO_TEAM, ...NO_FILTERS })).toBe(false);
  });

  test('the header’s switcher has a section per team', () => {
    expect(LIST_VIEW_KEY).toBe('vitrine.terminals.view');
    expect(
      switcherSections(show(TEAMED, TEAMS).groups).map((s) => [s.label, ids(s.sessions)]),
    ).toEqual([
      ['Needs you', ['notes']],
      ['Team Pages', ['search']],
      ['Team Checkout', ['cart', 'coupon']],
      ['shop', ['menu']],
    ]);
  });
});

describe('a member’s row', () => {
  test('says blocked with its words, and in its details who leads and what each says', () => {
    const at = (team: HostedTeam | null) => hosted('x', { team });
    expect(blockedWords(at(inTeam('t', { word: 'blocked', said: 'no key' })))).toBe(
      'Blocked: no key',
    );
    expect(blockedWords(at(inTeam('t', { word: 'blocked' })))).toBe('Blocked');
    expect(blockedWords(at(inTeam('t', { word: 'done', said: 'merged' })))).toBeNull();
    expect(blockedWords(at(null))).toBeNull();
    expect(teamFacts(at(inTeam('t', { role: 'lead', word: 'done', said: 'merged' })))).toEqual([
      'Leads the team',
      'Done: merged',
    ]);
    expect(teamFacts(at(null))).toEqual([]);
    expect(teamFacts(hosted('y'))).toEqual([]);
  });
});

describe('dragging a row into a team', () => {
  const { groups } = show(TEAMED, TEAMS);

  test('onto its heading or one of its rows; not into the team it is in', () => {
    expect(hasTeamHeadings(groups)).toBe(true);
    expect(hasTeamHeadings(show(LIST, []).groups)).toBe(false);
    expect(dropTeam(groups, ['menu'], 'loose:team:checkout')).toEqual({
      team: 'checkout',
      sessions: ['menu'],
    });
    expect(dropTeam(groups, ['menu', 'search'], 'cart')).toEqual({
      team: 'checkout',
      sessions: ['menu', 'search'],
    });
    expect(dropTeam(groups, ['cart'], 'loose:team:checkout')).toBeNull();
    expect(dropTeam(groups, ['cart'], 'coupon')).toBeNull();
  });

  test('a project’s heading and its rows put nothing into a team', () => {
    expect(dropTeam(groups, ['menu'], 'loose:p:p-shop')).toBeNull();
    expect(dropTeam(groups, ['cart'], 'menu')).toBeNull();
    // Under Needs you a row stands for no team, though it is in one.
    expect(dropTeam(groups, ['menu'], 'notes')).toBeNull();
  });

  test('an archived one goes into none', () => {
    const old = show([...TEAMED, hosted('old', { project: SHOP, archivedAt: 5 })], TEAMS).groups;
    const all = [
      ...old,
      { ...(old.at(-1) as (typeof old)[number]), sessions: [hosted('old', { archivedAt: 5 })] },
    ];
    expect(dropTeam(all, ['old'], 'loose:team:checkout')).toBeNull();
    expect(dropTeam(all, ['old', 'menu'], 'loose:team:checkout')?.sessions).toEqual(['menu']);
  });
});

describe('a row’s own place', () => {
  test('what needs the owner and a team’s lead have none to drag to; the others have', () => {
    const { groups } = show(TEAMED, TEAMS);
    expect(['notes', 'cart', 'search'].map((id) => staysPut(groups, id))).toEqual([
      true,
      true,
      true,
    ]);
    expect(['coupon', 'menu', 'gone'].map((id) => staysPut(groups, id))).toEqual([
      false,
      false,
      false,
    ]);
    // Teams not first: the lead is a row of its project like any other.
    expect(staysPut(show(TEAMED, undefined).groups, 'cart')).toBe(false);
  });
});

test('a stored filter by team counts for nothing once the list came without teams', () => {
  expect(teamFilter('checkout', { teams: [] })).toBe('checkout');
  expect(teamFilter('checkout', {})).toBeUndefined();
  expect(teamFilter('checkout', undefined)).toBe('checkout');
});

describe('what the menus offer', () => {
  const [coupon, search, cart, , menu] = TEAMED as [
    HostedSession,
    HostedSession,
    HostedSession,
    HostedSession,
    HostedSession,
  ];

  test('nothing where teams are off or unknown', () => {
    expect(teamChoices([coupon], undefined)).toBeUndefined();
  });

  test('one session: the other teams, taking it out, and leading', () => {
    expect(teamChoices([menu], TEAMS)).toEqual({
      to: [
        { id: 'pages', name: 'Pages' },
        { id: 'checkout', name: 'Checkout' },
      ],
      in: null,
      inTeam: false,
      canLead: false,
    });
    expect(teamChoices([coupon], TEAMS)).toEqual({
      to: [{ id: 'pages', name: 'Pages' }],
      in: 'checkout',
      inTeam: true,
      canLead: true,
    });
    expect(teamChoices([cart], TEAMS)?.canLead).toBe(false);
  });

  test('several: the team all of them are in is left out, any other stays', () => {
    expect(teamChoices([coupon, cart], TEAMS)).toEqual({
      to: [{ id: 'pages', name: 'Pages' }],
      in: null,
      inTeam: true,
      canLead: false,
    });
    expect(teamChoices([coupon, menu], TEAMS)?.to).toHaveLength(2);
    expect(leaving([coupon, search, menu], 'checkout')).toEqual([search]);
  });

  test('a team that ended meanwhile counts as none', () => {
    const lost = hosted('z', { team: inTeam('ended', { role: 'lead' }) });
    expect(teamChoices([lost], [])).toEqual({ to: [], in: null, inTeam: false, canLead: false });
  });
});

describe('the list, changed before the server answers', () => {
  const list = { sessions: TEAMED, teams: TEAMS };
  const team = (of: typeof list, id: string) => of.sessions.find((s) => s.id === id)?.team;
  const counts = (of: { teams: readonly TeamBrief[] }) =>
    of.teams.map((t) => [t.id, t.members, t.leadId]);

  test('put in, one from another team leaves it; both headings count again', () => {
    const next = withMembers(list, 'checkout', { add: ['menu', 'search'] });
    expect(team(next, 'menu')).toEqual(inTeam('checkout'));
    expect(team(next, 'search')).toEqual(inTeam('checkout'));
    expect(counts(next)).toEqual([
      ['checkout', 5, 'cart'],
      ['pages', 0, null],
    ]);
    // What did not change is the same row.
    expect(next.sessions[0]).toBe(TEAMED[0] as HostedSession);
  });

  test('taken out, and another lead: the one before is a member, its word kept', () => {
    const out = withMembers(list, 'checkout', { remove: ['cart', 'search'] });
    expect(team(out, 'cart')).toBeNull();
    expect(team(out, 'search')).toEqual(inTeam('pages', { role: 'lead' }));
    expect(counts(out)[0]).toEqual(['checkout', 2, null]);
    const led = withMembers(list, 'checkout', { lead: 'notes' });
    expect(team(led, 'notes')).toMatchObject({ role: 'lead', word: 'blocked' });
    expect(team(led, 'cart')?.role).toBe('member');
    expect(counts(led)[0]).toEqual(['checkout', 3, 'notes']);
  });

  test('ended: the heading goes, the sessions stay', () => {
    const next = withoutTeam(list, 'checkout');
    expect(ids(next.teams)).toEqual(['pages']);
    expect(ids(next.sessions)).toEqual(ids(TEAMED));
    expect(team(next, 'cart')).toBeNull();
    // An older server sends no teams.
    const older: Pick<HostedSessionsResponse, 'sessions' | 'teams'> = { sessions: LIST };
    expect(withoutTeam(older, 'checkout').teams).toBeUndefined();
  });

  test('where they were, for Undo', () => {
    expect(wereIn([TEAMED[2], TEAMED[0], TEAMED[4]] as HostedSession[])).toEqual([
      { team: 'checkout', sessions: ['cart', 'coupon'], lead: 'cart' },
      { team: null, sessions: ['menu'], lead: null },
    ]);
  });
});

describe('what New session begins with from a team', () => {
  test('the team, and where its lead works; the first of its sessions with no lead', () => {
    expect(teamSeed('pages', TEAMED)).toEqual({ team: 'pages', project: 'p-catalog' });
    const led = [
      hosted('docs', { project: CATALOG, team: inTeam('checkout') }),
      hosted('cart', { project: SHOP, team: inTeam('checkout', { role: 'lead' }) }),
    ];
    expect(teamSeed('checkout', led)).toEqual({ team: 'checkout', project: 'p-shop' });
    expect(teamSeed('checkout', led.slice(0, 1))).toEqual({
      team: 'checkout',
      project: 'p-catalog',
    });
    expect(teamSeed('empty', TEAMED)).toEqual({ team: 'empty' });
  });

  test('its mark keeps its colour when it is renamed', () => {
    const before = teamMark(brief('checkout', { name: 'Checkout' }));
    const after = teamMark(brief('checkout', { name: 'Payment' }));
    expect(before).toEqual({ icon: null, label: 'Checkout', seed: 'checkout' });
    expect(after.seed).toBe(before.seed);
  });
});

describe('the open session’s teammates', () => {
  test('its team, who leads, and everyone in it, as its page has them', () => {
    const mates = teammates(TEAMED[0], TEAMED, TEAMS);
    expect(mates && [mates.brief.name, mates.lead, ids(mates.members)]).toEqual([
      'Checkout',
      false,
      ['notes', 'cart', 'coupon'],
    ]);
    // Who waits on you, who is blocked, then the lead and the others.
    const stuck = hosted('stuck', { team: inTeam('checkout', { word: 'blocked', said: null }) });
    const four = teammates(TEAMED[0], [...TEAMED, stuck], TEAMS);
    expect(four && ids(four.members)).toEqual(['notes', 'stuck', 'cart', 'coupon']);
    expect(mates && chipWords(mates)).toBe('Checkout');
    const lead = teammates(TEAMED[2], TEAMED, TEAMS);
    expect(lead && chipWords(lead)).toBe('Checkout · lead');
  });

  test('none for a session in no team, or with teams off', () => {
    expect(teammates(TEAMED[4], TEAMED, TEAMS)).toBeNull();
    expect(teammates(TEAMED[0], TEAMED, undefined)).toBeNull();
    expect(teammates(undefined, TEAMED, TEAMS)).toBeNull();
  });
});

describe('a paused team', () => {
  const paused = (by: 'owner' | 'session' | 'vitrine') => ({ at: 1, by, why: null });
  const head = (over: Partial<TeamHead>, pause: TeamBrief['paused'] = null): TeamHead => ({
    brief: { ...brief('t1'), paused: pause },
    shown: 4,
    working: 0,
    blocked: 0,
    ...over,
  });

  test('its heading says so in a word beside its counts', () => {
    expect(headWords(head({ working: 3, blocked: 1 }))).toBe('3 of 4 working, 1 blocked');
    expect(headWords(head({ working: 3 }, paused('owner')))).toBe('Paused, 3 of 4 working');
    expect(workingWords(head({}))).toBe('4 sessions');
    expect(workingWords(head({ working: 3 }))).toBe('3 of 4 working');
    expect(workingWords(head({ working: 3, blocked: 1 }))).toBe('3 working');
    expect(workingWords(head({ working: 3 }, paused('owner')))).toBe('3 working');
    expect(workingWords(head({ working: 3, blocked: 1 }, paused('owner')))).toBeNull();
    expect(workingWords(head({}, paused('owner')))).toBeNull();
  });

  test('it can be written to and held where the server knows of a pause; a used budget is not lifted', () => {
    const ids = (pause: TeamBrief['paused']) => teamWork(pause).map((e) => e.id);
    expect(canWrite(brief('t1'))).toBe(false);
    expect(canWrite({ paused: null })).toBe(true);
    expect(ids(undefined)).toEqual([]);
    expect(ids(null)).toEqual(['messageTeam', 'pauseTeam']);
    expect(ids(paused('session'))).toEqual(['messageTeam', 'goOnTeam']);
    expect(ids(paused('vitrine'))).toEqual(['messageTeam']);
  });
});
