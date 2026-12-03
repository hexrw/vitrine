import { describe, expect, test } from 'bun:test';
import type { SessionCard, SessionStatus } from '@shared/types';
import {
  type BoardFilters,
  boardTally,
  byStatus,
  filterSessions,
  hasHidden,
  projectCounts,
  STATUSES,
  sessionsOfTicket,
  toEntries,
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

const none: BoardFilters = { query: '', project: null, evidenceOnly: false, showHidden: false };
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
    expect(tally).toEqual({ waiting: 1, working: 2, withEvidence: 2 });
  });
});
