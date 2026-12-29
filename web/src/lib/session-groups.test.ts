import { describe, expect, test } from 'bun:test';
import type { HostedSession, ProjectRef, SessionGroup } from '@shared/types';
import {
  dropMove,
  groupChoices,
  innerKey,
  keysAround,
  moveGroup,
  newGroupName,
  placeOfTarget,
  projectGroups,
  withFolders,
} from './session-groups';
import {
  filterSessions,
  groupSessions,
  NO_FILTERS,
  type Ordering,
  type StateKey,
  sortSessions,
  type TerminalFilters,
  type TerminalGroup,
  visibleIds,
} from './terminal-list';

const LABEL: Record<StateKey, string> = {
  needs: 'Needs you',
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
const SHOP = project('shop', 'shop');
const CATALOG = project('catalog', 'catalog');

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
  status: null,
  waitingFor: null,
  viewers: 0,
  project: SHOP,
  activeAt: 1,
  ...over,
});

const group = (id: string, over: Partial<SessionGroup> = {}): SessionGroup => ({
  id,
  projectKey: 'p:shop',
  parentId: null,
  name: id,
  position: 0,
  createdAt: 1,
  ...over,
});

const ids = (list: readonly HostedSession[] | undefined) => (list ?? []).map((s) => s.id);

/** The list as the Sessions page shapes it: filtered, ordered, under project headings, in groups. */
function shape(
  sessions: readonly HostedSession[],
  groups: readonly SessionGroup[],
  {
    order = 'manual',
    filters = NO_FILTERS,
    collapsed = [],
  }: { order?: Ordering; filters?: TerminalFilters; collapsed?: string[] } = {},
): TerminalGroup[] {
  const sorted = sortSessions(filterSessions(sessions, filters, 1000), order, 1000);
  const headings = groupSessions(sorted, 'project', order, collapsed, LABEL);
  const filtering = filters !== NO_FILTERS;
  return withFolders(headings, groups, { order, collapsed, filtering });
}

const SESSIONS = [
  hosted('a', { position: 0 }),
  hosted('b', { position: 1, groupId: 'release', state: 'running', status: 'busy' }),
  hosted('c', { position: 2, groupId: 'release', state: 'running', status: 'busy' }),
  hosted('d', { position: 3, groupId: 'bugs', state: 'running', status: 'idle' }),
  hosted('e', { position: 4, project: CATALOG, groupId: 'release' }),
];
const GROUPS = [
  group('bugs', { name: 'Bugs', position: 1 }),
  group('release', { name: 'Release', position: 0 }),
  group('ideas', { name: 'Ideas', position: 2 }),
];

describe('groups under a project', () => {
  test('without groups, the list is the list as before', () => {
    const headings = groupSessions(SESSIONS, 'project', 'manual', [], LABEL);
    const shaped = withFolders(headings, [], { order: 'manual', collapsed: [], filtering: false });
    expect(shaped).toEqual(headings);
    expect(shaped[0]?.folders).toBeUndefined();
  });

  test('rows in no group first, then each group in the owner’s order, each in the list’s order', () => {
    const [shop, catalog] = shape(SESSIONS, GROUPS);
    expect(ids(shop?.loose)).toEqual(['a']);
    expect(shop?.folders?.map((f) => [f.name, ids(f.sessions)])).toEqual([
      ['Release', ['b', 'c']],
      ['Bugs', ['d']],
      ['Ideas', []],
    ]);
    // A session whose group is another project's shows in no group in its own project.
    expect(catalog?.folders).toBeUndefined();
    expect(ids(catalog?.sessions)).toEqual(['e']);
  });

  test('a row that needs you leaves its group for the first heading, and its group stays', () => {
    const asks = SESSIONS.map((s) => (s.id === 'b' ? { ...s, status: 'waiting' as const } : s));
    const [needs, shop] = shape(asks, GROUPS);
    expect([needs?.key, ids(needs?.sessions)]).toEqual(['needs', ['b']]);
    expect(needs?.folders).toBeUndefined();
    expect(shop?.folders?.map((f) => [f.name, ids(f.sessions)])).toEqual([
      ['Release', ['c']],
      ['Bugs', ['d']],
      ['Ideas', []],
    ]);
  });

  test('every order sorts the rows inside a group; by name the groups go by name too', () => {
    const attention = shape(SESSIONS, GROUPS, { order: 'attention' })[0];
    expect(attention?.folders?.map((f) => ids(f.sessions))).toEqual([['b', 'c'], ['d'], []]);
    // By name the headings go by name too: catalog, then shop.
    const byName = shape(SESSIONS, GROUPS, { order: 'name' }).find((h) => h.key === 'p:shop');
    expect(byName?.folders?.map((f) => f.name)).toEqual(['Bugs', 'Ideas', 'Release']);
    const reversed = shape(
      SESSIONS.map((s) => ({ ...s, createdAt: s.position })),
      GROUPS,
      { order: 'created' },
    ).find((h) => h.key === 'p:shop');
    expect(reversed?.folders?.[0]?.sessions.map((s) => s.id)).toEqual(['c', 'b']);
  });

  test('a filter or a search hides the groups it leaves empty', () => {
    const working = shape(SESSIONS, GROUPS, { filters: { ...NO_FILTERS, states: ['working'] } })[0];
    expect(working?.folders?.map((f) => [f.name, ids(f.sessions)])).toEqual([
      ['Release', ['b', 'c']],
    ]);
    expect(ids(working?.loose)).toEqual([]);
    const query = shape(SESSIONS, GROUPS, { filters: { ...NO_FILTERS, query: 'd' } })[0];
    expect(query?.folders?.map((f) => f.name)).toEqual(['Bugs']);
  });

  test('a folded group says how many it holds and how many work', () => {
    const [shop] = shape(SESSIONS, GROUPS, { collapsed: ['g:release'] });
    const release = shop?.folders?.[0];
    expect(release).toMatchObject({ collapsed: true, needs: 0, working: 2 });
    expect(release?.sessions).toHaveLength(2);
    expect(shop?.folders?.[1]?.collapsed).toBe(false);
  });

  test('the keys walk the open rows top to bottom, past folded groups and headings', () => {
    expect(visibleIds(shape(SESSIONS, GROUPS))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(visibleIds(shape(SESSIONS, GROUPS, { collapsed: ['g:release'] }))).toEqual([
      'a',
      'd',
      'e',
    ]);
    expect(visibleIds(shape(SESSIONS, GROUPS, { collapsed: ['p:shop'] }))).toEqual(['e']);
  });

  test('a row’s keys: its heading’s and its group’s, the innermost folds first', () => {
    const shaped = shape(SESSIONS, GROUPS);
    expect(keysAround(shaped, 'c')).toEqual(['p:shop', 'g:release']);
    expect(keysAround(shaped, 'a')).toEqual(['p:shop']);
    expect(innerKey(shaped, 'd')).toBe('g:bugs');
    expect(innerKey(shaped, 'e')).toBe('p:catalog');
    expect(innerKey(shaped, 'gone')).toBeNull();
  });

  test('archived, a session keeps its group; removed, it is simply not listed', () => {
    const archived = SESSIONS.map((s) => (s.id === 'b' ? { ...s, archivedAt: 5 } : s));
    const live = shape(archived, GROUPS)[0];
    expect(ids(live?.folders?.[0]?.sessions)).toEqual(['c']);
    const view = shape(archived, GROUPS, { filters: { ...NO_FILTERS, quick: 'archived' } })[0];
    expect(view?.folders?.map((f) => [f.name, ids(f.sessions)])).toEqual([['Release', ['b']]]);
  });
});

describe('moving rows', () => {
  const shaped = shape(SESSIONS, GROUPS);

  test('dropped on a group or one of its rows: into that group', () => {
    expect(dropMove(shaped, ['a'], 'group:bugs')).toEqual({ group: 'bugs', sessions: ['a'] });
    expect(dropMove(shaped, ['a'], 'd')).toEqual({ group: 'bugs', sessions: ['a'] });
    expect(dropMove(shaped, ['a', 'b'], 'group:ideas')).toEqual({
      group: 'ideas',
      sessions: ['a', 'b'],
    });
  });

  test('dropped on the project’s heading or a row in no group: out of the group', () => {
    expect(dropMove(shaped, ['b'], 'loose:p:shop')).toEqual({ group: null, sessions: ['b'] });
    expect(dropMove(shaped, ['b', 'd'], 'a')).toEqual({ group: null, sessions: ['b', 'd'] });
  });

  test('the same place or another project: nothing moves', () => {
    expect(dropMove(shaped, ['b'], 'c')).toBeNull();
    expect(dropMove(shaped, ['a'], 'loose:p:shop')).toBeNull();
    expect(dropMove(shaped, ['e'], 'group:bugs')).toBeNull();
    expect(dropMove(shaped, ['a'], 'group:nowhere')).toBeNull();
    // Of several, only those of the target's project that are elsewhere.
    expect(dropMove(shaped, ['a', 'd', 'e'], 'group:bugs')).toEqual({
      group: 'bugs',
      sessions: ['a'],
    });
  });

  test('a target names its place', () => {
    expect(placeOfTarget(shaped, 'group:release')).toEqual({ project: 'p:shop', group: 'release' });
    expect(placeOfTarget(shaped, 'loose:p:catalog')).toEqual({ project: 'p:catalog', group: null });
    expect(placeOfTarget(shaped, 'c')).toEqual({ project: 'p:shop', group: 'release' });
  });

  test('a group moves up and down among its project’s', () => {
    expect(moveGroup(['r', 'b', 'i'], 'b', -1)).toEqual(['b', 'r', 'i']);
    expect(moveGroup(['r', 'b', 'i'], 'b', 1)).toEqual(['r', 'i', 'b']);
    expect(moveGroup(['r', 'b', 'i'], 'r', -1)).toBeNull();
    expect(moveGroup(['r', 'b', 'i'], 'i', 1)).toBeNull();
  });

  test('a new group’s name is one the project does not have yet', () => {
    expect(newGroupName([])).toBe('New group');
    expect(newGroupName(['Release', 'new group'])).toBe('New group 2');
    expect(newGroupName(['New group', 'New group 2'])).toBe('New group 3');
  });
});

describe('what the menus offer', () => {
  test('one row: its project’s other groups, Out of the group when it is in one', () => {
    const b = SESSIONS[1] as HostedSession;
    expect(groupChoices([b], ['p:shop'], GROUPS, true)).toEqual({
      shown: true,
      to: [
        { id: 'bugs', name: 'Bugs' },
        { id: 'ideas', name: 'Ideas' },
      ],
      inGroup: true,
      off: null,
    });
    const a = SESSIONS[0] as HostedSession;
    expect(groupChoices([a], ['p:shop'], GROUPS, true).to).toHaveLength(3);
    expect(groupChoices([a], ['p:shop'], GROUPS, true).inGroup).toBe(false);
    // A project with no group yet: nowhere to move to, but New group… is offered there.
    expect(groupChoices([a], ['p:catalog'], GROUPS, true)).toEqual({
      shown: true,
      to: [],
      inGroup: false,
      off: null,
    });
  });

  test('several rows: every group of their project when they are not all in one', () => {
    const rows = [SESSIONS[0], SESSIONS[1]] as HostedSession[];
    expect(groupChoices(rows, ['p:shop', 'p:shop'], GROUPS, true).to).toHaveLength(3);
    expect(groupChoices(rows, ['p:shop', 'p:catalog'], GROUPS, true).off).toBe(
      'The chosen sessions are in different projects',
    );
  });

  test('grouped other than by project, where groups do not show: not offered', () => {
    const a = SESSIONS[0] as HostedSession;
    expect(groupChoices([a], ['p:shop'], GROUPS, false)).toMatchObject({ shown: false, off: null });
  });

  test('a project’s groups: its own top level only, in order', () => {
    const nested = [...GROUPS, group('child', { parentId: 'release' })];
    expect(projectGroups(nested, 'p:shop').map((g) => g.id)).toEqual(['release', 'bugs', 'ideas']);
  });
});
