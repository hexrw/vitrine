import { describe, expect, test } from 'bun:test';
import { NO_PLACES, nodeRect, place } from '@shared/map-layout';
import { nodeKey, teamRegion } from '@shared/map-regions';
import type {
  ComputersResponse,
  HostedSession,
  HostedSessionsResponse,
  LinkedComputer,
  LinkedSession,
  MapResponse,
  TeamBrief,
} from '@shared/types';
import {
  found,
  linesOf,
  nextWaiting,
  regionMoved,
  relationsInWords,
  type Scene,
  sceneOf,
} from './scene';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: `/srv/work/${id}`,
  claudeSessionId: `claude-${id}`,
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: NOW - HOUR,
  updatedAt: NOW,
  startedAt: NOW - HOUR,
  exitedAt: null,
  lastAttachedAt: null,
  status: 'busy',
  waitingFor: null,
  viewers: 0,
  project: null,
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: NOW,
  statusAt: null,
  ...over,
});

const shop = {
  id: 'p-shop',
  name: 'shop',
  forge: null,
  forgeHost: null,
  repoPath: null,
} as NonNullable<HostedSession['project']>;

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

const list = (sessions: HostedSession[], teams: TeamBrief[] = []): HostedSessionsResponse => ({
  sessions,
  daemon: true,
  teams,
});

const scene = (
  sessions: HostedSession[],
  {
    teams,
    map,
    computers,
  }: { teams?: TeamBrief[]; map?: MapResponse; computers?: ComputersResponse } = {},
): Scene => sceneOf({ list: list(sessions, teams), computers, map, now: NOW });

const inTeam = (id: string, role: 'lead' | 'member' = 'member') => ({
  team: { id, role, word: null, said: null } as HostedSession['team'],
});

describe('who is on the map', () => {
  test('those that run and those that came to rest within a day, never an archived one', () => {
    const s = scene([
      hosted('runs'),
      hosted('rests', { state: 'sleeping', sleptAt: NOW - HOUR, status: null }),
      hosted('old', {
        state: 'sleeping',
        sleptAt: NOW - 30 * HOUR,
        startedAt: NOW - 40 * HOUR,
        createdAt: NOW - 40 * HOUR,
      }),
      hosted('away', { archivedAt: NOW - HOUR }),
    ]);
    expect(s.nodes.map((n) => n.title).sort()).toEqual(['rests', 'runs']);
    expect(s.node.get(nodeKey('rests'))?.faint).toBe(true);
  });

  test('the bar counts those that work: one that rests or waits for the person does not', () => {
    const s = scene([
      hosted('works', { status: 'busy' }),
      hosted('rests', { status: 'idle' }),
      hosted('asks', { status: 'waiting', waitingFor: 'an answer' }),
      hosted('sleeps', { state: 'sleeping', sleptAt: NOW - HOUR, status: null }),
    ]);
    expect([s.working, s.waiting]).toEqual([1, 1]);
  });

  test('a long-living session says so, and how it goes on by itself', () => {
    const s = scene([
      hosted('a', { long: { mode: 'long', state: null } }),
      hosted('b', { long: null }),
      hosted('c'),
    ]);
    expect(s.node.get(nodeKey('a'))?.long).toEqual({ mode: 'long', state: null });
    expect(s.node.get(nodeKey('b'))?.long).toBeNull();
    expect(s.node.get(nodeKey('c'))?.long).toBeNull();
  });

  test('a team has a region of its own, its lead first; the others stand with their project', () => {
    const s = scene(
      [
        hosted('b', { ...inTeam('t1'), project: shop, createdAt: NOW - 5 * HOUR }),
        hosted('a', { ...inTeam('t1', 'lead'), project: shop }),
        hosted('c', { project: shop }),
      ],
      { teams: [brief('t1', { name: 'Checkout', paused: { at: 1, by: 'owner', why: null } })] },
    );
    const team = s.region.get(teamRegion('t1'));
    expect(team).toMatchObject({ kind: 'team', name: 'Checkout', count: 2, paused: true });
    expect(s.regions.map((r) => r.name).sort()).toEqual(['Checkout', 'shop']);
    const mine = s.nodes.filter((n) => n.region === team?.key);
    expect(mine.map((n) => [n.title, n.lead, n.project])).toEqual([
      ['a', true, 'shop'],
      ['b', false, 'shop'],
    ]);
    // Under its project's own name it need not say it again.
    expect(s.node.get(nodeKey('c'))?.project).toBeNull();
  });

  test('a region ends under its last session: the rows kept free for more are not drawn', () => {
    const places = {
      regions: [{ key: 'f:a', x: 0, y: 0, cols: 2, rows: 3 }],
      nodes: [{ key: nodeKey('a'), region: 'f:a', col: 0, row: 1 }],
    };
    const s = scene([hosted('a')], { map: { places, starters: {} } });
    const [rect, card] = [s.regions[0]?.rect, s.nodes[0]?.rect];
    expect(rect?.h).toBe((card?.y ?? 0) + (card?.h ?? 0) + 24);
    expect(s.bounds?.h).toBe(rect?.h);
  });

  test('a session with no place yet stands in the cell the server will give it', () => {
    const places = {
      regions: [{ key: 'f:a', x: 480, y: 240, cols: 2, rows: 1 }],
      nodes: [{ key: nodeKey('a'), region: 'f:a', col: 1, row: 0 }],
    };
    const s = scene([hosted('a'), hosted('b', { cwd: '/srv/work/a' })], {
      map: { places, starters: {} },
    });
    expect(s.node.get(nodeKey('a'))?.rect.x).toBe(480 + 24 + 384);
    expect(s.node.get(nodeKey('b'))?.rect).toMatchObject({ x: 480 + 24, y: 240 + 96 });
  });

  test("a linked computer's sessions have its region, and ask for nobody while it is away", () => {
    const session = (key: string, over: Partial<LinkedSession> = {}): LinkedSession => ({
      key,
      hostedId: key.slice(2),
      sessionId: null,
      title: key,
      project: 'search',
      remote: null,
      branch: null,
      ticket: null,
      state: 'running',
      status: 'waiting',
      waitingFor: 'an answer',
      needsYou: true,
      statusAt: null,
      updatedAt: NOW,
      cacheUntil: null,
      path: `/sessions/${key.slice(2)}`,
      ...over,
    });
    const computers = (state: LinkedComputer['state']): ComputersResponse =>
      ({
        self: { name: 'Desk' },
        computers: [
          {
            id: 'c1',
            name: 'Studio',
            state,
            seenAt: NOW - HOUR,
            url: 'https://studio.example',
            sessions: [session('h:1'), session('h:2', { state: 'ended' })],
          },
        ],
      }) as unknown as ComputersResponse;
    const near = scene([], { computers: computers('connected' as LinkedComputer['state']) });
    expect(near.regions.map((r) => [r.kind, r.name, r.count, r.waits])).toEqual([
      ['computer', 'Studio', 1, 1],
    ]);
    expect(near.nodes[0]).toMatchObject({ key: 'c:c1/h:1', waits: true, project: 'search' });
    const away = scene([], { computers: computers('away') });
    expect(away.nodes[0]).toMatchObject({ waits: false, faint: true, shape: 'asleep' });
    expect(away.regions[0]?.lastSeenAt).toBe(NOW - HOUR);

    // Nobody in it: no region. One a person put there is not seen either, and keeps its place.
    const empty = { ...computers('away') };
    empty.computers = empty.computers.map((c) => ({ ...c, sessions: [] }));
    expect(scene([], { computers: empty }).regions).toEqual([]);
    const own = { key: 'c:c1', x: 0, y: 0, cols: 2, rows: 1, by: 'person' as const };
    const kept = scene([], {
      computers: empty,
      map: { places: { regions: [own], nodes: [] }, starters: {} },
    });
    expect(kept.regions).toEqual([]);
    expect(kept.places.regions).toContainEqual(own);
  });

  test("a linked computer's new sessions stand where the server will put them", () => {
    const linked = (key: string, updatedAt: number) =>
      ({
        key,
        title: key,
        state: 'running',
        status: 'busy',
        updatedAt,
        path: '/',
      }) as LinkedSession;
    const computers = {
      self: { name: 'Desk' },
      computers: [
        {
          id: 'c1',
          name: 'Studio',
          state: 'connected',
          url: 'https://studio.example',
          sessions: [linked('h:1', NOW), linked('h:2', NOW - HOUR), linked('h:3', NOW - 2 * HOUR)],
        },
      ],
    } as unknown as ComputersResponse;
    // As src/core/map/places.ts asks for them: by their keys, since all else of them changes.
    const wanted = ['h:1', 'h:2', 'h:3'].map((key) => ({
      key: `c:c1/${key}`,
      region: 'c:c1',
      since: 0,
    }));
    const { regions, nodes } = place(NO_PLACES, wanted);
    const s = scene([], { computers });
    expect(s.regions).toHaveLength(1);
    for (const n of nodes) {
      const region = regions[0];
      expect(region && s.node.get(n.key)?.rect).toEqual(region && nodeRect(region, n));
    }
  });
});

describe('the lines', () => {
  const overlap = (id: string) => [
    {
      session: { id: `claude-${id}`, title: null },
      files: ['src/cart.ts', 'src/tax.ts'],
      count: 5,
    },
  ];
  const sessions = [
    hosted('lead', inTeam('t1', 'lead')),
    hosted('member', inTeam('t1')),
    hosted('child', { overlaps: overlap('other'), tickets: ['PRJ-1'] }),
    hosted('other', { overlaps: overlap('child'), tickets: ['PRJ-2', 'PRJ-1'] }),
    hosted('branch', { parentId: 'claude-other', cwd: '/srv/work/other' }),
  ];
  const s = scene(sessions, {
    teams: [brief('t1')],
    map: {
      places: { regions: [], nodes: [] },
      starters: { member: 'lead', child: 'lead', other: 'gone' },
    },
  });

  test('an arrow from who started it, but not from a lead to its own team', () => {
    expect(s.lines.filter((l) => l.kind === 'started').map((l) => [l.from, l.to])).toEqual([
      [nodeKey('lead'), nodeKey('child')],
    ]);
  });

  test('two that change the same files have one line between them', () => {
    const files = s.lines.filter((l) => l.kind === 'files');
    expect(files).toHaveLength(1);
    expect(files[0]?.says).toBe('cart.ts, tax.ts and 3 more');
  });

  test('the chosen one has its branches and its ticket too', () => {
    const kinds = linesOf(s, nodeKey('other')).map((l) => [l.kind, l.from, l.to, l.says]);
    expect(kinds).toContainEqual(['branch', nodeKey('other'), nodeKey('branch'), undefined]);
    expect(kinds).toContainEqual(['ticket', nodeKey('other'), nodeKey('child'), 'PRJ-1']);
    expect(kinds).toHaveLength(3);
  });

  test('the same folder is said of a team’s, and not where the region is that folder’s', () => {
    const cwd = '/srv/work/shop';
    const both = scene(
      [
        hosted('a', { ...inTeam('t1'), cwd }),
        hosted('b', { ...inTeam('t1'), cwd }),
        hosted('c', { cwd }),
        hosted('d', { cwd }),
      ],
      { teams: [brief('t1')] },
    );
    const folders = (id: string) =>
      linesOf(both, nodeKey(id))
        .filter((l) => l.kind === 'folder')
        .map((l) => l.to)
        .sort();
    expect(folders('a')).toEqual([nodeKey('b'), nodeKey('c'), nodeKey('d')]);
    expect(folders('c')).toEqual([nodeKey('a'), nodeKey('b')]);
  });

  test('are said in words', () => {
    expect(relationsInWords(s, nodeKey('child'))).toEqual([
      'Started by lead',
      'Changes the same files as other: cart.ts, tax.ts and 3 more',
    ]);
    expect(relationsInWords(s, nodeKey('lead'))).toEqual(['Started child']);
  });
});

describe('finding', () => {
  const s = scene([
    hosted('1', { title: 'Cart rewrite', project: shop }),
    hosted('2', { title: 'Fix the cart', project: shop, status: 'waiting' }),
    hosted('3', { title: 'Tax', tickets: ['CART-9'] }),
    hosted('4', { title: 'Docs', status: 'waiting' }),
  ]);

  test('a title that begins with the word comes first, then one that holds it, then the rest', () => {
    expect(found(s.nodes, 'cart')?.map((n) => n.title)).toEqual([
      'Cart rewrite',
      'Fix the cart',
      'Tax',
    ]);
    expect(found(s.nodes, 'shop cart fix')?.map((n) => n.title)).toEqual(['Fix the cart']);
    expect(found(s.nodes, '  ')).toBeNull();
    expect(found(s.nodes, 'nothing')).toEqual([]);
  });

  test('a title typed whole comes before a longer one that begins with it', () => {
    const two = scene([
      hosted('a', { title: 'Release notes 34' }),
      hosted('b', { title: 'Release notes' }),
    ]);
    expect(found(two.nodes, 'release  Notes')?.map((n) => n.title)).toEqual([
      'Release notes',
      'Release notes 34',
    ]);
  });

  test('who waits longest is the first of those that wait, wherever it stands', () => {
    const waits = { status: 'waiting' } as const;
    const late = scene([
      hosted('a', { ...waits, activeAt: NOW - 60_000 }),
      hosted('b', { ...waits, activeAt: NOW - 3_600_000 }),
    ]);
    const [first, second] = [nextWaiting(late.nodes, null), nextWaiting(late.nodes, 's:b')];
    expect([first?.title, second?.title]).toEqual(['b', 'a']);
  });

  test('the next that waits goes round the map', () => {
    const waits = s.nodes.filter((n) => n.waits).map((n) => n.key);
    expect(waits).toHaveLength(2);
    expect(nextWaiting(s.nodes, null)?.key).toBe(waits[0]);
    expect(nextWaiting(s.nodes, waits[0] ?? null)?.key).toBe(waits[1]);
    expect(nextWaiting(s.nodes, waits[1] ?? null)?.key).toBe(waits[0]);
    expect(nextWaiting(scene([hosted('x')]).nodes, null)).toBeNull();
  });
});

test('a region that had to go elsewhere is told from one that only grew', () => {
  const at = (x: number, cols: number) => ({
    regions: [{ key: 'a', x, y: 0, cols, rows: 1 }],
    nodes: [],
  });
  expect(regionMoved(at(0, 2), at(480, 3))).toBe('a');
  expect(regionMoved(at(0, 2), at(0, 3))).toBeNull();
  expect(regionMoved(undefined, at(0, 3))).toBeNull();
  // The same size elsewhere: a person put it there, or all were laid out anew.
  expect(regionMoved(at(0, 2), at(480, 2))).toBeNull();
});

test('a region a person put there is not drawn while nobody is in it, and its place is kept', () => {
  const empty = { key: 'f:old', x: 4800, y: 0, cols: 2, rows: 1, by: 'person' as const };
  const s = sceneOf({
    list: { sessions: [hosted('a')], daemon: true } as never,
    computers: undefined,
    map: { places: { regions: [empty], nodes: [] }, starters: {} },
    now: NOW,
  });
  expect(s.regions.map((r) => r.key)).not.toContain('f:old');
  expect(s.regions).toHaveLength(1);
  expect(s.places.regions).toContainEqual(empty);
  expect((s.bounds?.x ?? 0) + (s.bounds?.w ?? 0)).toBeLessThan(4800);
});
