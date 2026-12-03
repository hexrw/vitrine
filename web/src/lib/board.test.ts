import { describe, expect, test } from 'bun:test';
import type { SessionCard, SessionStatus } from '@shared/types';
import {
  type BoardFilters,
  boardTally,
  byStatus,
  columnModes,
  columnTemplate,
  filterSessions,
  groupKeyOf,
  hasHidden,
  projectCounts,
  STATUSES,
  sessionsOfTicket,
  sortEntries,
  splitPinned,
  toEntries,
  workItemIdOf,
} from './board';

function card(id: string, fields: Partial<SessionCard> = {}): SessionCard {
  return {
    id,
    name: null,
    cwd: null,
    project: null,
    ticket: null,
    status: 'idle',
    waitingFor: null,
    host: null,
    branch: null,
    prUrl: null,
    summary: null,
    startedAt: null,
    updatedAt: null,
    endedAt: null,
    archived: false,
    counts: {},
    lastItemAt: 0,
    covers: [],
    ...fields,
  };
}

const none: BoardFilters = {
  query: '',
  project: null,
  evidenceOnly: false,
  showHidden: false,
  unreadOnly: false,
};
const ids = (list: { id: string }[]) => list.map((s) => s.id);

describe('filterSessions', () => {
  const sessions = [
    card('a', { name: 'Footer fix', project: 'recipebox', updatedAt: 10, counts: { image: 2 } }),
    card('b', { name: 'Infra alerts', project: 'infra', updatedAt: 30 }),
    card('c', { name: 'Old work', project: 'recipebox', updatedAt: 20, archived: true }),
    card('d', { ticket: 'PRJ-1090', cwd: '/w/prj-1090', updatedAt: 5, lastItemAt: 40 }),
  ];

  test('sorts by last activity, newest first, and leaves hidden sessions out', () => {
    expect(ids(filterSessions(sessions, none))).toEqual(['d', 'b', 'a']);
  });

  test('shows hidden sessions on request', () => {
    expect(ids(filterSessions(sessions, { ...none, showHidden: true }))).toEqual([
      'd',
      'b',
      'c',
      'a',
    ]);
  });

  test('narrows to one project', () => {
    expect(ids(filterSessions(sessions, { ...none, project: 'recipebox' }))).toEqual(['a']);
  });

  test('keeps only sessions with something to show', () => {
    expect(ids(filterSessions(sessions, { ...none, evidenceOnly: true }))).toEqual(['a']);
  });

  test('searches name, ticket, project, folder and id, every word anywhere', () => {
    expect(ids(filterSessions(sessions, { ...none, query: 'footer' }))).toEqual(['a']);
    expect(ids(filterSessions(sessions, { ...none, query: 'prj-1090' }))).toEqual(['d']);
    expect(ids(filterSessions(sessions, { ...none, query: 'INFRA' }))).toEqual(['b']);
    expect(ids(filterSessions(sessions, { ...none, query: 'fix recipebox' }))).toEqual(['a']);
    expect(ids(filterSessions(sessions, { ...none, query: 'fix infra' }))).toEqual([]);
    expect(ids(filterSessions(sessions, { ...none, query: '  ' }))).toEqual(['d', 'b', 'a']);
  });
});

describe('projectCounts', () => {
  test('counts visible sessions per project, most first, then by name', () => {
    const sessions = [
      card('a', { project: 'b-proj' }),
      card('b', { project: 'a-proj' }),
      card('c', { project: 'big' }),
      card('d', { project: 'big' }),
      card('e', { project: 'big', archived: true }),
      card('f'),
    ];
    expect(projectCounts(sessions, false)).toEqual([
      { project: 'big', count: 2 },
      { project: 'a-proj', count: 1 },
      { project: 'b-proj', count: 1 },
    ]);
    expect(projectCounts(sessions, true)[0]).toEqual({ project: 'big', count: 3 });
  });
});

describe('hasHidden', () => {
  test('tells whether any session is hidden', () => {
    expect(hasHidden([card('a')])).toBe(false);
    expect(hasHidden([card('a'), card('b', { archived: true })])).toBe(true);
  });
});

describe('toEntries by session', () => {
  test('gives one entry per session with its own numbers', () => {
    const entries = toEntries(
      [card('a', { status: 'busy', counts: { video: 1 }, covers: ['x'], updatedAt: 9 })],
      'sessions',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'session',
      key: 's:a',
      status: 'busy',
      total: 1,
      covers: ['x'],
      lastActive: 9,
    });
  });
});

describe('toEntries by ticket', () => {
  const sessions = [
    card('new', {
      ticket: 'PRJ-1',
      name: 'PRJ-1 Second pass',
      status: 'ended',
      updatedAt: 50,
      counts: { image: 2, link: 1 },
      covers: ['n1', 'n2', 'shared'],
      project: 'recipebox',
    }),
    card('solo', { name: 'No ticket', status: 'busy', updatedAt: 40 }),
    card('old', {
      ticket: 'PRJ-1',
      name: 'PRJ-1 First pass',
      status: 'waiting',
      waitingFor: 'input needed',
      updatedAt: 30,
      counts: { image: 1, video: 1 },
      covers: ['shared', 'o1', 'o2'],
      project: 'recipebox',
    }),
    card('lone', { ticket: 'PRJ-2', name: 'PRJ-2 Only one', status: 'idle', updatedAt: 20 }),
  ];
  const entries = toEntries(sessions, 'tickets');

  test('collapses sessions sharing a ticket into one entry, newest activity first', () => {
    expect(entries.map((e) => e.key)).toEqual(['t:PRJ-1', 's:solo', 's:lone']);
  });

  test('keeps a ticket with a single session as that session', () => {
    expect(entries[2]?.kind).toBe('session');
  });

  test('takes the most urgent status and the question it waits on', () => {
    const ticket = entries[0];
    expect(ticket?.status).toBe('waiting');
    expect(ticket?.waitingFor).toBe('input needed');
  });

  test('sums counts, merges covers without repeats, and counts its sessions', () => {
    const ticket = entries[0];
    if (ticket?.kind !== 'ticket') throw new Error('expected a ticket entry');
    expect(ticket.counts).toEqual({ image: 3, link: 1, video: 1 });
    expect(ticket.total).toBe(5);
    expect(ticket.covers).toEqual(['n1', 'n2', 'shared', 'o1']);
    expect(ticket.sessions.map((s) => s.id)).toEqual(['new', 'old']);
    expect(ticket.ticket).toBe('PRJ-1');
    expect(ticket.name).toBe('Second pass');
    expect(ticket.project).toBe('recipebox');
    expect(ticket.lastActive).toBe(50);
  });

  test('carries what the waiting session needs, and the newest plan progress', () => {
    const needs = { kind: 'question' as const, text: 'Which port?', since: 5 };
    const list = toEntries(
      [
        card('a', { ticket: 'T-9', updatedAt: 9, progress: { done: 2, total: 5 } }),
        card('b', { ticket: 'T-9', updatedAt: 8, status: 'waiting', needs }),
        card('c', { updatedAt: 7, progress: { done: 1, total: 1 }, needs: null }),
      ],
      'tickets',
    );
    expect(list.map((e) => [e.key, e.needs, e.progress])).toEqual([
      ['t:T-9', needs, { done: 2, total: 5 }],
      ['s:c', null, { done: 1, total: 1 }],
    ]);
  });

  test('orders urgency as waiting, busy, idle, ended', () => {
    const order: SessionStatus[] = ['ended', 'idle', 'busy', 'waiting'];
    const statusOf = (statuses: SessionStatus[]) =>
      toEntries(
        statuses.map((status, i) => card(`x${i}`, { ticket: 'T-1', status })),
        'tickets',
      )[0]?.status;
    expect(statusOf(order)).toBe('waiting');
    expect(statusOf(['ended', 'idle', 'busy'])).toBe('busy');
    expect(statusOf(['ended', 'idle'])).toBe('idle');
    expect(statusOf(['ended', 'ended'])).toBe('ended');
  });
});

describe('byStatus', () => {
  test('splits entries into the four columns, keeping their order', () => {
    const entries = toEntries(
      [
        card('a', { status: 'busy', updatedAt: 4 }),
        card('b', { status: 'waiting', updatedAt: 3 }),
        card('c', { status: 'busy', updatedAt: 2 }),
        card('d', { status: 'ended', updatedAt: 1 }),
      ],
      'sessions',
    );
    const columns = byStatus(entries);
    expect(columns.busy.map((e) => e.key)).toEqual(['s:a', 's:c']);
    expect(columns.waiting.map((e) => e.key)).toEqual(['s:b']);
    expect(columns.idle).toEqual([]);
    expect(columns.ended.map((e) => e.key)).toEqual(['s:d']);
  });
});

describe('sessionsOfTicket', () => {
  test('finds every session of a ticket, hidden ones too, newest first, in any case', () => {
    const sessions = [
      card('a', { ticket: 'PRJ-813', updatedAt: 1 }),
      card('b', { ticket: 'PRJ-8130', updatedAt: 9 }),
      card('c', { ticket: 'prj-813', updatedAt: 5, archived: true }),
      card('d', { updatedAt: 7 }),
    ];
    expect(ids(sessionsOfTicket(sessions, 'PRJ-813'))).toEqual(['c', 'a']);
    expect(ids(sessionsOfTicket(sessions, ' prj-813 '))).toEqual(['c', 'a']);
    expect(sessionsOfTicket(sessions, 'PRJ-1')).toEqual([]);
  });
});

describe('STATUSES', () => {
  test('puts the sessions waiting on you first', () => {
    expect(STATUSES).toEqual(['waiting', 'busy', 'idle', 'ended']);
  });
});

describe('boardTally', () => {
  test('counts what needs the owner and what has something to show', () => {
    const tally = boardTally([
      card('a', { status: 'waiting', counts: { image: 2 } }),
      card('b', { status: 'busy' }),
      card('c', { status: 'busy', counts: { video: 1 } }),
      card('d', { status: 'ended', archived: true, counts: { image: 1 } }),
    ]);
    expect(tally).toEqual({ waiting: 1, working: 2, withEvidence: 2, unread: 0 });
  });
});

describe('unread and hidden projects', () => {
  const sessions = [
    card('a', { unread: true, newItems: 2, updatedAt: 3 }),
    card('b', { updatedAt: 2, projectId: 'p1', project: 'quiet' }),
    card('c', { unread: true, updatedAt: 1, projectId: 'p2' }),
  ];

  test('the unread filter keeps sessions with something new', () => {
    expect(ids(filterSessions(sessions, { ...none, unreadOnly: true }))).toEqual(['a', 'c']);
  });

  test('projects the owner hid stay off the board unless chosen', () => {
    const hidden = { ...none, hiddenProjects: ['p1'] };
    expect(ids(filterSessions(sessions, hidden))).toEqual(['a', 'c']);
    expect(ids(filterSessions(sessions, { ...hidden, project: 'quiet' }))).toEqual(['b']);
  });

  test('the tally counts unread sessions', () => {
    expect(boardTally(sessions).unread).toBe(2);
  });

  test('a ticket entry is unread when any of its sessions is, and adds up the new items', () => {
    const [entry] = toEntries(
      [
        card('x', { ticket: 'T-1', unread: true, newItems: 2 }),
        card('y', { ticket: 'T-1', unread: true, newItems: 1 }),
      ],
      'tickets',
    );
    expect(entry).toMatchObject({ unread: true, newItems: 3 });
  });
});

describe('grouping by work item', () => {
  const main = (key: string) => ({
    id: key,
    tracker: 'jira' as const,
    key,
    url: null,
    title: null,
    state: null,
    stateCategory: null,
    link: { main: true, created: false, source: 'session' as const },
  });

  test('a session without a ticket field groups under its main work item', () => {
    expect(groupKeyOf(card('a', { ticket: ' PRJ-9 ' }))).toBe('PRJ-9');
    expect(groupKeyOf(card('b', { workItems: [main('PRJ-7')] }))).toBe('PRJ-7');
    expect(groupKeyOf(card('c'))).toBeNull();
    const entries = toEntries(
      [card('a', { ticket: 'PRJ-7', updatedAt: 2 }), card('b', { workItems: [main('PRJ-7')] })],
      'tickets',
    );
    expect(entries.map((e) => e.key)).toEqual(['t:PRJ-7']);
  });
});

describe('pins and sorting', () => {
  const entries = toEntries(
    [
      card('old', { updatedAt: 3, startedAt: 2, counts: { image: 5 } }),
      card('new', { updatedAt: 9, startedAt: 1, counts: { image: 1 } }),
      card('pin', { updatedAt: 5, startedAt: 4, pinned: true, pinnedAt: 7 }),
    ],
    'sessions',
  );

  test('sorts by last activity, most evidence or start', () => {
    expect(sortEntries(entries, 'active').map((e) => e.key)).toEqual(['s:new', 's:pin', 's:old']);
    expect(sortEntries(entries, 'evidence').map((e) => e.key)).toEqual(['s:old', 's:new', 's:pin']);
    expect(sortEntries(entries, 'started').map((e) => e.key)).toEqual(['s:pin', 's:old', 's:new']);
  });

  test('pinned entries go to a group of their own', () => {
    const { pinned, rest } = splitPinned(sortEntries(entries, 'active'));
    expect(pinned.map((e) => e.key)).toEqual(['s:pin']);
    expect(rest.map((e) => e.key)).toEqual(['s:new', 's:old']);
  });
});

describe('columnModes', () => {
  const columns = byStatus(
    toEntries(
      [
        card('w', { status: 'waiting' }),
        card('b', { status: 'busy' }),
        card('i', { status: 'idle' }),
        card('e', { status: 'ended' }),
      ],
      'sessions',
    ),
  );

  test('quiet columns are rails until opened; the loud ones are open', () => {
    expect(columnModes(columns, [])).toEqual({
      waiting: 'open',
      busy: 'open',
      idle: 'rail',
      ended: 'rail',
    });
    expect(columnModes(columns, ['ended']).ended).toBe('open');
  });

  test('an empty column is a rail, and something is always open', () => {
    const quiet = byStatus(toEntries([card('i', { status: 'idle' })], 'sessions'));
    expect(columnModes(quiet, [])).toEqual({
      waiting: 'empty',
      busy: 'empty',
      idle: 'open',
      ended: 'empty',
    });
  });
});

describe('columnTemplate', () => {
  test('rails are narrow; open columns share the width by their cards, up to four, never under a card', () => {
    const counts = { waiting: 1, busy: 3, idle: 28, ended: 0 };
    expect(
      columnTemplate({ waiting: 'open', busy: 'open', idle: 'rail', ended: 'empty' }, counts),
    ).toBe('minmax(13.5rem,1fr) minmax(13.5rem,3fr) 3.25rem 3.25rem');
    expect(
      columnTemplate({ waiting: 'open', busy: 'open', idle: 'open', ended: 'empty' }, counts),
    ).toBe('minmax(13.5rem,1fr) minmax(13.5rem,3fr) minmax(13.5rem,4fr) 3.25rem');
  });
});

describe('workItemIdOf', () => {
  test("finds a ticket's work item among the cards' links, in any case", () => {
    const link = { main: true, created: false, source: 'session' as const };
    const item = {
      id: 'w1',
      tracker: 'jira' as const,
      key: 'PRJ-1424',
      url: null,
      title: null,
      state: null,
      stateCategory: null,
      link,
    };
    const sessions = [card('a'), card('b', { workItems: [item] })];
    expect(workItemIdOf(sessions, 'prj-1424')).toBe('w1');
    expect(workItemIdOf(sessions, 'PRJ-1')).toBe(null);
  });
});
