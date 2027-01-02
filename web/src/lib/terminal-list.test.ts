import { describe, expect, test } from 'bun:test';
import type { CacheStatus, HostedSession, ProjectRef, SessionBlocker } from '@shared/types';
import { askingCount, hostedTitle, keyAt, rowTitle } from './hosted';
import {
  aliveCount,
  barState,
  DEFAULT_VIEW,
  filterSessions,
  groupKeyOf,
  groupSessions,
  hasFilters,
  longCount,
  NO_FILTERS,
  NO_TICKET,
  nextNeedingYou,
  noneShown,
  noTerminalChoice,
  oneLine,
  parseView,
  projectChoices,
  quickCounts,
  reorderRun,
  rowDetail,
  type StateKey,
  shortAgo,
  sortSessions,
  stateChoices,
  stateOf,
  stepFrom,
  type TerminalView,
  ticketOf,
  ticketTitles,
  unseen,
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

const ids = (list: readonly HostedSession[]) => list.map((s) => s.id);

describe('states', () => {
  test('a row is needs you, working, idle or sleeping, however it stopped', () => {
    expect(stateOf(hosted('a', { state: 'running', status: 'waiting' }))).toBe('needs');
    expect(stateOf(hosted('b', { state: 'running', dialog: 'trust' }))).toBe('needs');
    expect(stateOf(hosted('c', { state: 'running', status: 'busy' }))).toBe('working');
    expect(stateOf(hosted('d', { state: 'running' }))).toBe('working');
    expect(stateOf(hosted('e', { state: 'running', status: 'idle' }))).toBe('idle');
    expect(stateOf(hosted('f', { state: 'sleeping' }))).toBe('sleeping');
    expect(stateOf(hosted('g', { state: 'exited' }))).toBe('sleeping');
  });

  test('one whose Claude session runs in another tool is running elsewhere, unless it runs here', () => {
    expect(stateOf(hosted('a', { state: 'sleeping', liveElsewhere: true }))).toBe('elsewhere');
    expect(stateOf(hosted('b', { state: 'exited', liveElsewhere: true }))).toBe('elsewhere');
    expect(stateOf(hosted('c', { state: 'running', status: 'idle', liveElsewhere: true }))).toBe(
      'idle',
    );
  });

  test('needs you counts questions and the folder trust dialog, nothing else', () => {
    const list = [
      hosted('a', { state: 'running', status: 'waiting' }),
      hosted('b', { state: 'running', dialog: 'trust' }),
      hosted('c', { state: 'running', status: 'idle' }),
      // The dialog only waits on the owner before Claude has a status.
      hosted('d', { state: 'running', status: 'busy', dialog: 'trust' }),
      hosted('e', { state: 'exited', status: null }),
    ];
    expect(askingCount(list)).toBe(2);
    expect(stateChoices(list, LABEL).map((c) => [c.key, c.count])).toEqual([
      ['needs', 2],
      ['working', 1],
      ['idle', 1],
      ['elsewhere', 0],
      ['sleeping', 1],
    ]);
    // Archived ones are out of the counts.
    const archived = hosted('z', { state: 'sleeping', archivedAt: 5, archivedWhy: 'owner' });
    expect(stateChoices([...list, archived], LABEL).find((c) => c.key === 'sleeping')?.count).toBe(
      1,
    );
    expect(projectChoices([archived])).toEqual([]);
  });
});

describe('filters', () => {
  const list = [
    hosted('coupon', { project: SHOP, tickets: ['SHOP-12'], title: 'Coupon rounding' }),
    hosted('search', { project: CATALOG, claudeTitle: 'Faster product search', title: null }),
    hosted('notes', { state: 'running', status: 'waiting' }),
    hosted('cart', { project: SHOP, cwd: '/Users/me/Work/shop-worktrees/cart' }),
  ];

  test('by several projects at once, a folder standing for a project it is in no known one', () => {
    expect(ids(filterSessions(list, { ...NO_FILTERS, projects: ['p:p-shop'] }))).toEqual([
      'coupon',
      'cart',
    ]);
    expect(
      ids(filterSessions(list, { ...NO_FILTERS, projects: ['p:p-catalog', 'f:notes'] })),
    ).toEqual(['search', 'notes']);
    expect(projectChoices(list)).toEqual([
      { key: 'p:p-shop', label: 'shop', count: 2, needs: 0 },
      { key: 'p:p-catalog', label: 'catalog', count: 1, needs: 0 },
      { key: 'f:notes', label: 'notes', count: 1, needs: 1 },
    ]);
  });

  test('by state', () => {
    expect(ids(filterSessions(list, { ...NO_FILTERS, states: ['needs'] }))).toEqual(['notes']);
    expect(ids(filterSessions(list, { ...NO_FILTERS, states: ['sleeping', 'needs'] }))).toEqual(
      ids(list),
    );
  });

  test('running elsewhere is a state of its own, kept when stored', () => {
    const away = hosted('away', { liveElsewhere: true });
    const withAway = [...list, away];
    expect(ids(filterSessions(withAway, { ...NO_FILTERS, states: ['elsewhere'] }))).toEqual([
      'away',
    ]);
    expect(ids(filterSessions(withAway, { ...NO_FILTERS, states: ['sleeping'] }))).not.toContain(
      'away',
    );
    const view: TerminalView = {
      ...DEFAULT_VIEW,
      filters: { ...NO_FILTERS, states: ['elsewhere'] },
    };
    expect(parseView(viewWord(view)).filters.states).toEqual(['elsewhere']);
  });

  test('by text over the title, folder, ticket and project, every word found', () => {
    const find = (query: string) => ids(filterSessions(list, { ...NO_FILTERS, query }));
    expect(find('shop-12')).toEqual(['coupon']);
    expect(find('product')).toEqual(['search']);
    expect(find('catalog')).toEqual(['search']);
    expect(find('worktrees')).toEqual(['cart']);
    expect(find('SHOP rounding')).toEqual(['coupon']);
    expect(find('shop nothing')).toEqual([]);
  });
});

describe('the quick filter', () => {
  const list = [
    hosted('asks', { state: 'running', status: 'waiting' }),
    hosted('trust', { state: 'running', dialog: 'trust' }),
    hosted('busy', { state: 'running', status: 'busy' }),
    hosted('idle', { state: 'running', status: 'idle' }),
    hosted('away', { state: 'sleeping', liveElsewhere: true }),
    hosted('sleeps', { state: 'sleeping' }),
    hosted('ended', { state: 'exited' }),
    hosted('done', { state: 'sleeping', archivedAt: 5, archivedWhy: 'owner' }),
    hosted('old', { state: 'exited', archivedAt: 6, archivedWhy: 'untouched' }),
  ];

  test('counts every session, those that run here, those that need the owner, and the archived apart', () => {
    expect(quickCounts(list)).toEqual({ all: 7, running: 4, needs: 2, archived: 2 });
    expect(quickCounts([])).toEqual({ all: 0, running: 0, needs: 0, archived: 0 });
  });

  test('archived sessions show only under Archived, where the search and projects still apply', () => {
    const quick = (q: TerminalView['filters']['quick'], query = '') =>
      ids(filterSessions(list, { ...NO_FILTERS, quick: q, query }));
    expect(quick('all')).not.toContain('done');
    expect(quick('archived')).toEqual(['done', 'old']);
    expect(quick('archived', 'old')).toEqual(['old']);
    expect(parseView('{"filters":{"quick":"archived"}}').filters.quick).toBe('archived');
  });

  test('lets through what it names, on top of the other filters', () => {
    const quick = (q: TerminalView['filters']['quick'], states: StateKey[] = []) =>
      ids(filterSessions(list, { ...NO_FILTERS, quick: q, states }));
    expect(quick('all')).toEqual(ids(list).filter((id) => id !== 'done' && id !== 'old'));
    // Running elsewhere does not run here.
    expect(quick('running')).toEqual(['asks', 'trust', 'busy', 'idle']);
    expect(quick('needs')).toEqual(['asks', 'trust']);
    expect(quick('running', ['idle', 'sleeping'])).toEqual(['idle']);
  });

  test('is a filter: Clear filters takes it off, and it is remembered', () => {
    expect(hasFilters({ ...NO_FILTERS, quick: 'running' })).toBe(true);
    expect(NO_FILTERS.quick).toBe('all');
    const view: TerminalView = { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, quick: 'needs' } };
    expect(parseView(viewWord(view)).filters.quick).toBe('needs');
    expect(parseView('{"filters":{"quick":"bogus"}}').filters.quick).toBe('all');
    expect(parseView(null).filters.quick).toBe('all');
  });

  test('one computer chosen counts as a filter and is kept; which sessions stay is the page’s', () => {
    const filters = { ...NO_FILTERS, computer: 'b' };
    expect(hasFilters(filters)).toBe(true);
    expect(hasFilters({ ...NO_FILTERS, computer: undefined })).toBe(false);
    expect(parseView(viewWord({ ...DEFAULT_VIEW, filters })).filters.computer).toBe('b');
    expect(parseView('{"filters":{"computer":3}}').filters.computer).toBeUndefined();
    expect(ids(filterSessions(list, filters))).toEqual(ids(filterSessions(list, NO_FILTERS)));
  });
});

describe('order', () => {
  const list = [
    hosted('b-old', { position: 0, createdAt: 30, activeAt: 100 }),
    hosted('a-new', { position: 1, createdAt: 50, activeAt: 300 }),
    hosted('c-waits', {
      position: 2,
      createdAt: 10,
      activeAt: 50,
      state: 'running',
      status: 'waiting',
    }),
    hosted('a-10', { position: 3, createdAt: 20, activeAt: 200 }),
  ];

  test('needs you first, then the latest activity (the default)', () => {
    expect(DEFAULT_VIEW.order).toBe('attention');
    expect(ids(sortSessions(list, 'attention'))).toEqual(['c-waits', 'a-new', 'a-10', 'b-old']);
  });

  test('by activity, name (numbers as numbers), creation, or by hand', () => {
    expect(ids(sortSessions(list, 'active'))).toEqual(['a-new', 'a-10', 'b-old', 'c-waits']);
    expect(ids(sortSessions(list, 'name'))).toEqual(['a-10', 'a-new', 'b-old', 'c-waits']);
    expect(ids(sortSessions(list, 'created'))).toEqual(['a-new', 'b-old', 'a-10', 'c-waits']);
    expect(ids(sortSessions(list, 'manual'))).toEqual(['b-old', 'a-new', 'c-waits', 'a-10']);
  });

  test('what runs here comes before what does not, even when nothing needs the owner', () => {
    const idle = hosted('idle-old', {
      position: 5,
      activeAt: 20,
      state: 'running',
      status: 'idle',
    });
    const busy = hosted('busy-old', {
      position: 6,
      activeAt: 10,
      state: 'running',
      status: 'busy',
    });
    const calm = list.filter((s) => s.id !== 'c-waits');
    expect(ids(sortSessions([...calm, busy, idle], 'attention'))).toEqual([
      'idle-old',
      'busy-old',
      'a-new',
      'a-10',
      'b-old',
    ]);
    // Needs you stays first of all.
    expect(ids(sortSessions([...list, busy, idle], 'attention')).slice(0, 3)).toEqual([
      'c-waits',
      'idle-old',
      'busy-old',
    ]);
  });

  test('running elsewhere does not come first: it goes by its activity', () => {
    const away = hosted('away', { position: 4, activeAt: 400, liveElsewhere: true });
    expect(ids(sortSessions([...list, away], 'attention'))).toEqual([
      'c-waits',
      'away',
      'a-new',
      'a-10',
      'b-old',
    ]);
  });

  test('a record from an older server is placed by its own times', () => {
    const old = hosted('old', { activeAt: undefined, startedAt: 400, createdAt: 2 });
    expect(ids(sortSessions([...list, old], 'active'))[0]).toBe('old');
  });
});

describe('the cache', () => {
  const NOW = Date.UTC(2026, 11, 7, 12, 0);
  const MIN = 60_000;
  /** A cache refreshed `ago` minutes before NOW, living an hour. */
  const cache = (ago: number): CacheStatus => ({
    refreshedAt: NOW - ago * MIN,
    expiresAt: NOW - ago * MIN + 60 * MIN,
    lifetimeMs: 60 * MIN,
    lifetimeFrom: 'written',
    tokens: 100_000,
  });
  const list = [
    hosted('gone-long', { position: 0, activeAt: 10, cache: cache(300) }),
    hosted('unknown', { position: 1, activeAt: 90, cache: null }),
    hosted('fresh', { position: 2, activeAt: 80, cache: cache(1) }),
    hosted('older-server', { position: 3, activeAt: 70 }),
    hosted('gone-now', { position: 4, activeAt: 20, cache: cache(61) }),
    hosted('nearly', { position: 5, activeAt: 30, cache: cache(55) }),
  ];

  test('soonest to expire: alive by time left, then expired most recent first, then unknown', () => {
    expect(ids(sortSessions(list, 'cache', NOW))).toEqual([
      'nearly',
      'fresh',
      'gone-now',
      'gone-long',
      'unknown',
      'older-server',
    ]);
    // Ten minutes on, the nearly expired one has expired and goes first among the expired.
    expect(ids(sortSessions(list, 'cache', NOW + 10 * MIN)).slice(0, 3)).toEqual([
      'fresh',
      'nearly',
      'gone-now',
    ]);
  });

  test('the filter keeps the sessions whose cache is alive, and is remembered', () => {
    const filters = { ...NO_FILTERS, cache: true };
    expect(hasFilters(filters)).toBe(true);
    expect(ids(filterSessions(list, filters, NOW))).toEqual(['fresh', 'nearly']);
    expect(ids(filterSessions(list, filters, NOW + 10 * MIN))).toEqual(['fresh']);
    expect(aliveCount(list, NOW)).toBe(2);
    const view: TerminalView = { ...DEFAULT_VIEW, order: 'cache', filters };
    expect(parseView(viewWord(view))).toEqual(view);
    // A view stored before the filter existed has it off.
    expect(parseView('{"filters":{"quick":"all"}}').filters.cache).toBe(false);
  });
});

describe('sessions without a terminal', () => {
  const list = [
    hosted('chat', { backing: 'chat' }),
    hosted('term', { backing: 'terminal' }),
    hosted('older'),
  ];

  test('the filter keeps those through the Agent SDK; a view stored before it has it off', () => {
    const filters = { ...NO_FILTERS, noTerminal: true };
    expect(hasFilters(filters)).toBe(true);
    expect(ids(filterSessions(list, filters))).toEqual(['chat']);
    expect(parseView('{"filters":{"cache":true}}').filters.noTerminal).toBe(false);
  });

  test('it is offered while there is one, one can be made, or it is on', () => {
    const terminals = list.slice(1);
    expect(noTerminalChoice(list, NO_FILTERS, false)).toBe(1);
    expect(noTerminalChoice(terminals, NO_FILTERS, false)).toBeNull();
    expect(noTerminalChoice(terminals, NO_FILTERS, true)).toBe(0);
    expect(noTerminalChoice(terminals, { ...NO_FILTERS, noTerminal: true }, false)).toBe(0);
  });
});

describe('long-living', () => {
  const list = [
    hosted('keeper', { long: { mode: 'long' } }),
    hosted('brief', { long: null }),
    hosted('older server'),
  ];
  test('the filter keeps those alone; a view stored before it has it off', () => {
    const filters = { ...NO_FILTERS, long: true };
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters(filters)).toBe(true);
    expect(filterSessions(list, filters).map((s) => s.id)).toEqual(['keeper']);
    expect(longCount(list)).toBe(1);
    expect(parseView('{"filters":{"cache":true}}').filters.long).toBe(false);
    expect(parseView('{"filters":{"long":true}}').filters.long).toBe(true);
  });
});

describe('groups', () => {
  const list = [
    hosted('notes', { state: 'running', status: 'waiting', activeAt: 10 }),
    hosted('coupon', { project: SHOP, activeAt: 50 }),
    hosted('search', { project: CATALOG, state: 'running', status: 'idle', activeAt: 40 }),
    hosted('cart', { project: SHOP, state: 'exited', activeAt: 30 }),
  ];

  test('by project: what needs you first, then a group where its first session comes', () => {
    const groups = groupSessions(
      sortSessions(list, 'attention'),
      'project',
      'attention',
      [],
      LABEL,
    );
    // The group of a session that runs comes before those of sessions that do not.
    expect(groups.map((g) => [g.key, g.label, ids(g.sessions), g.needs])).toEqual([
      ['needs', 'Needs you', ['notes'], 1],
      ['p:p-catalog', 'catalog', ['search'], 0],
      ['p:p-shop', 'shop', ['coupon', 'cart'], 0],
    ]);
  });

  test('by project in name order, the groups go by name', () => {
    const groups = groupSessions(sortSessions(list, 'name'), 'project', 'name', [], LABEL);
    expect(groups.map((g) => g.label)).toEqual(['Needs you', 'catalog', 'shop']);
  });

  test('what needs you: first whatever the grouping and the order, the longest wait first, once', () => {
    const waits = [
      ...list,
      hosted('late', { project: SHOP, state: 'running', status: 'waiting', statusAt: 900 }),
      hosted('early', { project: SHOP, state: 'running', status: 'waiting', statusAt: 5 }),
    ];
    for (const grouping of ['project', 'state', 'ticket', 'none'] as const) {
      for (const order of ['attention', 'name', 'manual'] as const) {
        const groups = groupSessions(sortSessions(waits, order), grouping, order, [], LABEL);
        expect(groups[0]).toMatchObject({ key: 'needs', label: 'Needs you', needs: 3 });
        expect(ids(groups[0]?.sessions ?? [])).toEqual(['early', 'notes', 'late']);
        const rest = groups.slice(1);
        expect(rest.reduce((n, g) => n + g.needs, 0)).toBe(0);
        expect(rest.flatMap((g) => ids(g.sessions)).toSorted()).toEqual([
          'cart',
          'coupon',
          'search',
        ]);
      }
    }
    // It folds as any other.
    expect(groupSessions(waits, 'none', 'attention', ['needs'], LABEL)[0]?.collapsed).toBe(true);
  });

  test('by state, most urgent first; empty states left out', () => {
    const groups = groupSessions(sortSessions(list, 'active'), 'state', 'active', [], LABEL);
    expect(groups.map((g) => [g.label, ids(g.sessions)])).toEqual([
      ['Needs you', ['notes']],
      ['Idle', ['search']],
      // However it stopped, a session that does not run sleeps.
      ['Sleeping', ['coupon', 'cart']],
    ]);
  });

  test('by state, running elsewhere comes after the running ones and before sleeping', () => {
    const away = hosted('away', { liveElsewhere: true, activeAt: 60 });
    const groups = groupSessions(
      sortSessions([...list, away], 'active'),
      'state',
      'active',
      [],
      LABEL,
    );
    expect(groups.map((g) => g.label)).toEqual([
      'Needs you',
      'Idle',
      'Running elsewhere',
      'Sleeping',
    ]);
  });

  test('folded groups keep their sessions but the keys pass them by; one list never folds', () => {
    const sorted = sortSessions(list, 'attention');
    const groups = groupSessions(sorted, 'project', 'attention', ['p:p-shop'], LABEL);
    expect(groups.find((g) => g.key === 'p:p-shop')?.collapsed).toBe(true);
    expect(visibleIds(groups)).toEqual(['notes', 'search']);
    const flat = groupSessions(sorted, 'none', 'attention', ['all'], LABEL);
    expect(flat.map((g) => [g.key, g.collapsed, g.sessions.length])).toEqual([
      ['needs', false, 1],
      ['all', false, 3],
    ]);
    expect(groupSessions([], 'none', 'attention', [], LABEL)).toEqual([]);
  });
});

describe('grouped by ticket', () => {
  const list = [
    hosted('coupon', { tickets: ['PRJ-1'], activeAt: 50 }),
    hosted('search', { tickets: ['PRJ-2'], activeAt: 40 }),
    hosted('notes', { activeAt: 60 }),
    // Its own ticket first: the one it groups under, however the key was written.
    hosted('cart', { tickets: [' PRJ-1 ', 'PRJ-9'], activeAt: 30 }),
  ];
  const titles = ticketTitles([
    { workItems: [{ key: 'PRJ-1', title: 'Fix the cart' }] },
    { workItems: [{ key: 'PRJ-1', title: 'A later title' }] },
    { workItems: [{ key: 'PRJ-2', title: null }] },
    {},
  ]);

  test('a session groups under its first ticket; one without groups under no ticket', () => {
    expect(ticketOf(list[3] as HostedSession)).toBe('PRJ-1');
    expect(ticketOf(hosted('x', { tickets: ['  ', 'PRJ-4'] }))).toBe('PRJ-4');
    expect(ticketOf(hosted('y'))).toBeNull();
    expect(groupKeyOf(list[3] as HostedSession, 'ticket')).toBe('t:PRJ-1');
    expect(groupKeyOf(hosted('y'), 'ticket')).toBe(NO_TICKET);
  });

  test('the titles the cards know, by key: the first kept, none for an untitled ticket', () => {
    expect([...titles]).toEqual([['PRJ-1', 'Fix the cart']]);
  });

  test('one heading per key with its title when known, where its first session comes; No ticket last', () => {
    const groups = groupSessions(
      sortSessions(list, 'active'),
      'ticket',
      'active',
      [],
      LABEL,
      titles,
    );
    expect(groups.map((g) => [g.key, g.label, ids(g.sessions)])).toEqual([
      ['t:PRJ-1', 'PRJ-1: Fix the cart', ['coupon', 'cart']],
      ['t:PRJ-2', 'PRJ-2', ['search']],
      ['t:', 'No ticket', ['notes']],
    ]);
    // No folders by ticket: a drag between two tickets has no group to move into.
    expect(groups.every((g) => g.folders === undefined)).toBe(true);
  });

  test('in name order the tickets go by name, and No ticket stays last; a folded one is passed by', () => {
    const groups = groupSessions(sortSessions(list, 'name'), 'ticket', 'name', ['t:PRJ-2'], LABEL);
    expect(groups.map((g) => g.label)).toEqual(['PRJ-1', 'PRJ-2', 'No ticket']);
    expect(groups.find((g) => g.key === 't:PRJ-2')?.collapsed).toBe(true);
    expect(visibleIds(groups)).toEqual(['cart', 'coupon', 'notes']);
  });

  test('the grouping is remembered like the others', () => {
    const view: TerminalView = { ...DEFAULT_VIEW, group: 'ticket' };
    expect(parseView(viewWord(view)).group).toBe('ticket');
    expect(
      parseView(viewWord(view, { group: 'ticket', order: 'attention' }), {
        group: 'ticket',
        order: 'attention',
      }).group,
    ).toBe('ticket');
  });
});

describe('the keys', () => {
  test('j and k step through the visible order and wrap', () => {
    expect(stepFrom(['a', 'b', 'c'], 'b', 1)).toBe('c');
    expect(stepFrom(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(stepFrom(['a', 'b', 'c'], 'a', -1)).toBe('c');
    // From a session the list does not show (filtered out, or folded away): an end.
    expect(stepFrom(['a', 'b'], 'zz', 1)).toBe('a');
    expect(stepFrom(['a', 'b'], null, -1)).toBe('b');
    expect(stepFrom([], 'a', 1)).toBeNull();
  });

  test('the next session that needs you comes after the current one, wrapping', () => {
    const list = [
      hosted('a', { state: 'running', status: 'waiting' }),
      hosted('b'),
      hosted('c', { state: 'running', dialog: 'trust' }),
      hosted('d'),
    ];
    expect(nextNeedingYou(list, 'a')?.id).toBe('c');
    expect(nextNeedingYou(list, 'c')?.id).toBe('a');
    expect(nextNeedingYou(list, 'b')?.id).toBe('c');
    expect(nextNeedingYou(list, null)?.id).toBe('a');
    expect(nextNeedingYou([hosted('x')], null)).toBeNull();
  });
});

describe('reordering by hand', () => {
  test("a run dragged within its group takes the run's places; the others keep theirs", () => {
    const all = ['s1', 'c1', 's2', 'c2', 's3'];
    // The shop group (s1, s2, s3): s3 dragged to the top.
    expect(reorderRun(all, ['s3', 's1', 's2'])).toEqual(['s3', 'c1', 's1', 'c2', 's2']);
    // Only the rows a filter let through move.
    expect(reorderRun(all, ['s3', 's1'])).toEqual(['s3', 'c1', 's2', 'c2', 's1']);
  });
});

describe('new since you last looked', () => {
  const SINCE = 1_000;
  const done = hosted('a', { state: 'running', status: 'idle', startedAt: 100, statusAt: 50_000 });

  test('a turn that ended, or a question asked, after the last look', () => {
    expect(unseen(done, undefined, SINCE)).toBe(true);
    expect(unseen(done, 60_000, SINCE)).toBe(false);
    expect(unseen({ ...done, lastAttachedAt: 70_000 }, 20_000, SINCE)).toBe(false);
    const asks = { ...done, status: 'waiting' as const, statusAt: 90_000 };
    expect(unseen(asks, 60_000, SINCE)).toBe(true);
    const trust = hosted('t', { state: 'running', dialog: 'trust', startedAt: 80_000 });
    expect(unseen(trust, 60_000, SINCE)).toBe(true);
  });

  test('not while someone has it open, while it works, once it stopped, or for a session that only came up', () => {
    expect(unseen({ ...done, viewers: 1 }, undefined, SINCE)).toBe(false);
    expect(unseen({ ...done, status: 'busy' }, undefined, SINCE)).toBe(false);
    expect(unseen({ ...done, state: 'exited' }, undefined, SINCE)).toBe(false);
    expect(unseen({ ...done, startedAt: 48_000 }, undefined, SINCE)).toBe(false);
    // Before the marks began: no news.
    expect(unseen(done, undefined, 100_000)).toBe(false);
  });
});

describe('titles and times', () => {
  test('the ticket stands on its own, the name without it in front', () => {
    expect(
      rowTitle(hosted('a', { title: 'SHOP-12 Coupon rounding', tickets: ['SHOP-12'] })),
    ).toEqual({ ticket: 'SHOP-12', name: 'Coupon rounding' });
    expect(rowTitle(hosted('a', { title: 'Coupons', tickets: ['SHOP-12'] }))).toEqual({
      ticket: 'SHOP-12',
      name: 'Coupons',
    });
    expect(rowTitle(hosted('a', { title: 'Coupons' }))).toEqual({ ticket: null, name: 'Coupons' });
  });

  test('the ticket key shows once, whatever the title does with it', () => {
    const title = (t: string, tickets: string[] = ['PRJ-123']) =>
      rowTitle(hosted('a', { title: t, tickets }));
    // The title is only the key, in any case or with a stray separator: the key alone, once.
    expect(title('PRJ-123')).toEqual({ ticket: null, name: 'PRJ-123' });
    expect(title('prj-123')).toEqual({ ticket: null, name: 'prj-123' });
    expect(title('PRJ-123:')).toEqual({ ticket: null, name: 'PRJ-123:' });
    // Starts with the key: the key, then the rest.
    expect(title('PRJ-123 Fix login')).toEqual({ ticket: 'PRJ-123', name: 'Fix login' });
    // Starts with the key and a separator: the separator goes too.
    expect(title('PRJ-123: Fix login')).toEqual({ ticket: 'PRJ-123', name: 'Fix login' });
    expect(title('PRJ-123 – Fix login')).toEqual({ ticket: 'PRJ-123', name: 'Fix login' });
    expect(title('PRJ-123-fix-login')).toEqual({ ticket: 'PRJ-123', name: 'fix-login' });
    // Says the key further on: the title as it is, without the key in front of it.
    expect(title('Review PRJ-123 before release')).toEqual({
      ticket: null,
      name: 'Review PRJ-123 before release',
    });
    // Another key that only starts like it: not the key, which stays in front.
    expect(title('PRJ-1234 Fix login')).toEqual({ ticket: 'PRJ-123', name: 'PRJ-1234 Fix login' });
    expect(title('XPRJ-123 notes')).toEqual({ ticket: 'PRJ-123', name: 'XPRJ-123 notes' });
    // No key in the title, or no ticket at all.
    expect(title('Fix login')).toEqual({ ticket: 'PRJ-123', name: 'Fix login' });
    expect(title('Fix login', [])).toEqual({ ticket: null, name: 'Fix login' });
  });

  test('keyAt finds a key only as a whole word', () => {
    expect(keyAt('PRJ-123', 'PRJ-123')).toBe(0);
    expect(keyAt('see prj-123.', 'PRJ-123')).toBe(4);
    expect(keyAt('PRJ-1234 then PRJ-123', 'PRJ-123')).toBe(14);
    expect(keyAt('PRJ-1234', 'PRJ-123')).toBe(-1);
    expect(keyAt('anything', '')).toBe(-1);
  });

  test("a folder's name gives way to Claude's title for the session", () => {
    const s = hosted('a', { title: 'shop', cwd: '/w/shop', claudeTitle: 'Fix coupon rounding' });
    expect(hostedTitle(s)).toBe('Fix coupon rounding');
    expect(hostedTitle({ ...s, title: 'Coupons' })).toBe('Coupons');
    expect(hostedTitle({ ...s, claudeTitle: null })).toBe('shop');
  });

  test("a title herdr cut gives way to Claude's full title; one given in Vitrine never does", () => {
    const full = 'PRJ-1215 [Sales] Invoice Settings > Send a Reminder to the client';
    const cut = full.slice(0, 50);
    const imported = hosted('a', { origin: 'herdr', title: cut, claudeTitle: `  ${full} ` });
    expect(hostedTitle(imported)).toBe(full);
    expect(rowTitle({ ...imported, tickets: ['PRJ-1215'] }).name).toBe(
      '[Sales] Invoice Settings > Send a Reminder to the client',
    );
    // Typed in Vitrine (a new session's title, or a rename of one): kept as typed.
    expect(hostedTitle({ ...imported, origin: 'new' })).toBe(cut);
    expect(hostedTitle({ ...imported, origin: 'resume' })).toBe(cut);
    // Not the start of Claude's title, or all of it: herdr's own.
    expect(hostedTitle({ ...imported, title: 'Deals contract' })).toBe('Deals contract');
    expect(hostedTitle({ ...imported, title: full })).toBe(full);
  });

  test('a title cut at herdr’s or Claude Code’s fixed length ends with an ellipsis', () => {
    // Cut in both places: herdr's label at 50 characters, Claude's own title at 73.
    const claude = 'PRJ-1215 [Sales] Invoice Settings > Send a Reminder - Fill in the due dat';
    const label = claude.slice(0, 50);
    expect([claude.length, label.length]).toEqual([73, 50]);
    const both = hosted('a', { origin: 'herdr', title: label, claudeTitle: claude });
    expect(hostedTitle(both)).toBe(`${claude}…`);
    expect(rowTitle({ ...both, tickets: ['PRJ-1215'] }).name).toBe(
      '[Sales] Invoice Settings > Send a Reminder - Fill in the due dat…',
    );
    // Only herdr's label known: it is the cut one.
    expect(hostedTitle({ ...both, claudeTitle: null })).toBe(`${label}…`);
    // Claude's title for a session started here without a title (the folder's name).
    expect(hostedTitle(hosted('b', { title: 'b', cwd: '/w/b', claudeTitle: claude }))).toBe(
      `${claude}…`,
    );
    // A title typed in Vitrine is whole, whatever its length.
    expect(hostedTitle({ ...both, origin: 'new', title: label })).toBe(label);
    // At the length but ending on a mark or a space (trimmed): cannot be told, left alone.
    const sentence = `${claude.slice(0, 72)}.`;
    expect(hostedTitle({ ...both, title: null, claudeTitle: sentence })).toBe(sentence);
    expect(hostedTitle({ ...both, title: `${label.slice(0, 49)})`, claudeTitle: null })).toBe(
      `${label.slice(0, 49)})`,
    );
    // Shorter or longer than the cut: whole.
    expect(hostedTitle({ ...both, claudeTitle: claude.slice(0, 72) })).toBe(claude.slice(0, 72));
    expect(hostedTitle({ ...both, title: label.slice(0, 49), claudeTitle: null })).toBe(
      label.slice(0, 49),
    );
  });

  test('a row with nothing to say on its second line is one line', () => {
    const shop = '/Users/me/Work/shop';
    const line = (over: Partial<HostedSession>, byProject = true) =>
      oneLine(rowDetail(hosted('a', { project: SHOP, cwd: shop, ...over }), byProject));
    // Under its project's heading, in the project's own folder: nothing to add.
    expect(line({ state: 'sleeping' })).toBe(true);
    expect(line({ state: 'running', status: 'busy' })).toBe(true);
    expect(line({ state: 'running', status: 'idle' })).toBe(true);
    // A worktree, a question, running elsewhere, how it ended, or the project when not grouped
    // by it: two lines.
    expect(line({ cwd: '/Users/me/Work/shop-worktrees/coupon' })).toBe(false);
    expect(line({ state: 'running', status: 'waiting' })).toBe(false);
    expect(line({ liveElsewhere: true })).toBe(false);
    expect(line({ state: 'exited' })).toBe(false);
    expect(line({ state: 'sleeping' }, false)).toBe(false);
  });

  test('the second line tells rows apart; the state only where the mark cannot say it', () => {
    const worktree = '/Users/me/Work/shop-worktrees/coupon';
    const row = (over: Partial<HostedSession>) =>
      rowDetail(hosted('a', { project: SHOP, cwd: worktree, ...over }), true);
    expect(row({ state: 'running', status: 'busy' })).toEqual({ text: 'coupon', tone: 'plain' });
    expect(row({ state: 'sleeping' })).toEqual({ text: 'coupon', tone: 'plain' });
    // In the project's own checkout, under its heading, nothing repeats the heading.
    expect(row({ cwd: '/Users/me/Work/shop' })).toEqual({ text: '', tone: 'plain' });
    expect(rowDetail(hosted('a', { project: SHOP }), false).text).toBe('shop');
    expect(
      row({ state: 'running', status: 'waiting', waitingFor: 'permission to run Bash' }),
    ).toEqual({ text: 'Asking now · permission to run Bash', tone: 'needs' });
    expect(
      row({ state: 'running', status: null, dialog: 'shell', dialogText: 'Update? [Y/n]' }),
    ).toEqual({
      text: 'Waiting in the shell before Claude starts · “Update? [Y/n]”',
      tone: 'needs',
    });
    expect(stateOf(hosted('s', { state: 'running', dialog: 'shell' }))).toBe('needs');
    expect(row({ liveElsewhere: true })).toEqual({
      text: 'Running elsewhere: close it there first',
      tone: 'elsewhere',
    });
    expect(row({ state: 'exited', exitReason: 'crashed', exitCode: 3 })).toEqual({
      text: 'Crashed, code 3 · coupon',
      tone: 'plain',
    });
  });

  test('why a session sleeps or was archived, since when; a wake in its turn; a restart', () => {
    const now = 100 * 3_600_000;
    const worktree = '/Users/me/Work/shop-worktrees/coupon';
    const row = (over: Partial<HostedSession>) =>
      rowDetail(hosted('a', { project: SHOP, cwd: worktree, startedAt: 1, ...over }), true, now, {
        sleepAfterHours: 6,
        archiveAfterDays: 30,
      }).text;
    expect(row({ sleptWhy: 'idle', sleptAt: now - 3 * 3_600_000 })).toBe(
      'Slept after 6 h idle · 3h ago · coupon',
    );
    expect(row({ exitedAt: now - 60_000 })).toBe('Slept when Vitrine restarted · 1m ago · coupon');
    expect(row({ state: 'exited', exitReason: 'stopped', exitedAt: now - 5000 })).toBe(
      'Sleeping, stopped by you · just now · coupon',
    );
    expect(row({ archivedAt: now - 2 * 86_400_000, archivedWhy: 'untouched' })).toBe(
      'Archived after 30 days untouched · 2d ago · coupon',
    );
    expect(row({ archivedAt: now, archivedWhy: 'gone' })).toBe(
      'Archived: its temporary folder is gone · just now · coupon',
    );
    expect(row({ wakeAhead: 2 })).toBe('Waking, 2 ahead');
    expect(row({ state: 'running', status: 'idle', restartResumedAt: 5 })).toBe(
      'Resumed after a restart · coupon',
    );
    expect(
      rowDetail(
        hosted('b', { state: 'running', status: 'idle', restartResumedAt: 5, cutBusy: true }),
        false,
      ),
    ).toEqual({ text: 'Interrupted while working · b', tone: 'needs' });
  });

  test('the bar names the state as the row does: why it sleeps and since when, or its label', () => {
    const now = 100 * 3_600_000;
    const bar = (over: Partial<HostedSession>) =>
      barState(hosted('a', { startedAt: 1, ...over }), now, {
        sleepAfterHours: 6,
        archiveAfterDays: 30,
      });
    expect(bar({ state: 'exited', exitReason: 'stopped', exitedAt: now - 5000 })).toBe(
      'Sleeping, stopped by you · just now',
    );
    expect(bar({ sleptWhy: 'idle', sleptAt: now - 3 * 3_600_000 })).toBe(
      'Slept after 6 h idle · 3h ago',
    );
    expect(bar({ archivedAt: now, archivedWhy: 'gone' })).toBe(
      'Archived: its temporary folder is gone · just now',
    );
    // Brought over and never run here: nothing to say of how it stopped.
    expect(bar({ startedAt: null })).toBe('Sleeping');
    expect(bar({ state: 'running', status: 'idle' })).toBe('Idle');
    // Working: for how long, by when Claude's status began; not before a minute, nor unknown.
    const working = (statusAt?: number | null) =>
      bar({ state: 'running', status: 'busy', statusAt });
    expect(working(now - 2 * 60_000 - 5000)).toBe('Working, 2 min');
    expect(working(now - 65 * 60_000)).toBe('Working, 1 h 5 min');
    expect(working(now - 59_000)).toBe('Working');
    expect(working(now + 5000)).toBe('Working');
    expect(working(null)).toBe('Working');
    expect(working()).toBe('Working');
    expect(bar({ state: 'running', status: 'idle', statusAt: now - 3_600_000 })).toBe('Idle');
    expect(bar({ wakeAhead: 2, sleptWhy: 'idle', sleptAt: now })).toBe('Waking, 2 ahead');
  });

  test('how long ago, in a few characters', () => {
    const now = 100 * 86_400_000;
    expect(shortAgo(now - 20_000, now)).toBe('now');
    expect(shortAgo(now - 4 * 60_000, now)).toBe('4m');
    expect(shortAgo(now - 3 * 3_600_000, now)).toBe('3h');
    expect(shortAgo(now - 2 * 86_400_000, now)).toBe('2d');
    expect(shortAgo(now - 21 * 86_400_000, now)).toBe('3w');
  });
});

describe('remembering the view', () => {
  test('comes back as stored; anything unknown falls back to the default', () => {
    const view: TerminalView = {
      group: 'state',
      order: 'manual',
      filters: {
        projects: ['p:p-shop', 'f:notes'],
        states: ['needs'],
        query: 'coupon',
        quick: 'running',
        cache: true,
        noTerminal: true,
        long: true,
      },
      collapsed: ['p:p-catalog'],
    };
    expect(parseView(viewWord(view))).toEqual(view);
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
    expect(parseView('{"group":"tickets","order":7,"filters":{"states":["asleep"]}}')).toEqual(
      DEFAULT_VIEW,
    );
    expect(parseView('[1,2]')).toEqual(DEFAULT_VIEW);
  });

  test('a grouping and order this browser has not chosen follow the owner’s defaults', () => {
    const defaults = { group: 'state', order: 'name' } as const;
    expect(parseView(null, defaults)).toMatchObject(defaults);
    // Picking the default stores nothing, so a later change of the default reaches this browser.
    const word = viewWord({ ...DEFAULT_VIEW, ...defaults }, defaults);
    expect(JSON.parse(word)).not.toHaveProperty('group');
    expect(parseView(word, { group: 'none', order: 'active' })).toMatchObject({
      group: 'none',
      order: 'active',
    });
    // Its own choice stays.
    const own = viewWord({ ...DEFAULT_VIEW, group: 'project', order: 'manual' }, defaults);
    expect(parseView(own, defaults)).toMatchObject({ group: 'project', order: 'manual' });
  });
});

describe('when the filters let nothing through', () => {
  test('the quick filter alone offers Show all; the empty Archived view says what Done does', () => {
    const archived = noneShown({ ...NO_FILTERS, quick: 'archived' });
    expect(archived.quickOnly).toBe('archived');
    expect(archived.text).toBe(
      'Nothing is archived. Done, in a session’s menu or with E, archives it: it leaves the list, the board and the counts, sleeps, and waits here until Bring back. Nothing is deleted.',
    );
    expect(noneShown({ ...NO_FILTERS, quick: 'needs' })).toEqual({
      text: 'No session is asking now.',
      quickOnly: 'needs',
    });
    // Other filters too: one Clear filters for all of them.
    expect(noneShown({ ...NO_FILTERS, quick: 'archived', query: 'cart' }).quickOnly).toBeNull();
  });
});

describe('a blocked session', () => {
  const blocker = {
    id: 'b1',
    what: 'merging pull request 99',
    by: 'auto',
    guard: null,
    why: '[Merge Without Review]',
    since: 50,
    more: 0,
  } as unknown as SessionBlocker;
  const row = (over: Partial<HostedSession>) =>
    ({
      id: 'h1',
      title: 'Ship it',
      cwd: '/x/shop',
      state: 'running',
      status: 'busy',
      viewers: 0,
      archivedAt: null,
      blocker,
      ...over,
    }) as unknown as HostedSession;
  const LINE = 'Blocked: merging pull request 99: the safety check refused';

  test('outranks working, resting and sleeping, and its row says what and who refused', () => {
    for (const s of [row({}), row({ status: 'idle' }), row({ state: 'sleeping', status: null })]) {
      expect(stateOf(s)).toBe('needs');
      expect(rowDetail(s, true)).toEqual({ text: LINE, tone: 'needs' });
      expect(barState(s)).toBe('Blocked');
    }
    expect(askingCount([row({}), row({ blocker: null })])).toBe(1);
  });

  test('a question it asks right now comes first; an archived one is not blocked', () => {
    expect(rowDetail(row({ status: 'waiting', waitingFor: 'input needed' }), true).text).not.toBe(
      LINE,
    );
    expect(stateOf(row({ state: 'sleeping', status: null, archivedAt: 5 }))).toBe('sleeping');
  });

  test('is news until the person looked at it since', () => {
    expect(unseen(row({}), 10, 0)).toBe(true);
    expect(unseen(row({}), 60, 0)).toBe(false);
  });
});
