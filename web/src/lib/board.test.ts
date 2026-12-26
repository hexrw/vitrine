import { describe, expect, test } from 'bun:test';
import type { Density, SessionCard, SessionStatus } from '@shared/types';
import { CARD_SIZE, cardHeight } from './app';
import {
  type BoardFilters,
  type BoardSection,
  boardSections,
  boardTally,
  byStatus,
  type CardRow,
  cardFace,
  cardRows,
  choicesWord,
  countLabel,
  entryWords,
  FLOW,
  filterSessions,
  flowView,
  groupKeyOf,
  hasHidden,
  parseChoices,
  peekCount,
  projectCounts,
  SECTIONS,
  type SectionView,
  STATUSES,
  sessionCount,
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

  test('the Archived view lists the archived sessions only, the search applying', () => {
    expect(ids(filterSessions(sessions, { ...none, archivedOnly: true }))).toEqual(['c']);
    expect(ids(filterSessions(sessions, { ...none, archivedOnly: true, query: 'footer' }))).toEqual(
      [],
    );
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
    // The Archived view counts the archived ones only.
    expect(projectCounts(sessions, true)).toEqual([{ project: 'big', count: 1 }]);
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
    expect(tally).toEqual({ waiting: 1, working: 2, withEvidence: 2, unread: 0, toCheck: 0 });
  });
});

describe('waiting for your check', () => {
  const brief = (state: 'verified' | 'read' | 'checked' | 'wrong', waiting: boolean) => ({
    state,
    waiting,
    ran: 1,
    seen: 0,
    read: 0,
    notChecked: 0,
    at: 1,
  });
  const sessions = [
    card('a', { checks: brief('verified', true), updatedAt: 3 }),
    card('b', { checks: brief('checked', false), updatedAt: 2 }),
    card('c', { updatedAt: 1 }),
    card('d', { checks: brief('read', true), archived: true }),
  ];

  test('the filter keeps the sessions reported done that the owner has not looked at', () => {
    expect(ids(filterSessions(sessions, { ...none, checkOnly: true }))).toEqual(['a']);
    expect(boardTally(sessions).toCheck).toBe(1);
  });

  test("an entry carries its session's state; a ticket takes the newest session's that has one", () => {
    expect(toEntries(sessions.slice(0, 1), 'sessions')[0]?.checks).toMatchObject({
      state: 'verified',
    });
    const [ticket] = toEntries(
      [
        card('x', { ticket: 'T-2', updatedAt: 5 }),
        card('y', { ticket: 'T-2', updatedAt: 4, checks: brief('wrong', false) }),
      ],
      'tickets',
    );
    expect(ticket?.checks?.state).toBe('wrong');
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

describe('board sections', () => {
  const entries = sortEntries(
    toEntries(
      [
        card('w', { status: 'waiting', updatedAt: 9 }),
        card('b1', { status: 'busy', updatedAt: 8 }),
        card('p', { status: 'idle', updatedAt: 7, pinned: true }),
        card('b2', { status: 'busy', updatedAt: 6 }),
        card('i', { status: 'idle', updatedAt: 5 }),
        card('e', { status: 'ended', updatedAt: 4 }),
      ],
      'sessions',
    ),
    'active',
  );
  const shape = (sections: BoardSection[]) =>
    sections.map((s) => [s.id, s.state, s.entries.map((e) => e.key)]);

  test('stack top to bottom by how much they need the owner, pinned first', () => {
    expect(SECTIONS).toEqual(['pinned', 'waiting', 'busy', 'idle', 'ended']);
    expect(shape(boardSections(entries, {}))).toEqual([
      ['pinned', 'open', ['s:p']],
      ['waiting', 'open', ['s:w']],
      ['busy', 'open', ['s:b1', 's:b2']],
      ['idle', 'auto', ['s:i']],
      ['ended', 'auto', ['s:e']],
    ]);
  });

  test('a section with nothing in it is left out', () => {
    const quiet = entries.filter((e) => e.status !== 'waiting' && !e.pinned);
    expect(boardSections(quiet, {}).map((s) => s.id)).toEqual(['busy', 'idle', 'ended']);
  });

  test('open or closed as the owner chose, except Asking now, which always shows', () => {
    const sections = boardSections(entries, { pinned: 'closed', busy: 'closed', idle: 'open' });
    expect(sections.map((s) => [s.id, s.state, s.collapsible])).toEqual([
      ['pinned', 'closed', true],
      ['waiting', 'open', false],
      ['busy', 'closed', true],
      ['idle', 'open', true],
      ['ended', 'auto', true],
    ]);
  });

  test('when the owner closed every section with cards, the first status section opens', () => {
    const quiet = entries.filter((e) => e.status === 'idle' || e.status === 'ended');
    const closed = { pinned: 'closed', idle: 'closed', ended: 'closed' } as const;
    expect(boardSections(quiet, closed).map((s) => [s.id, s.state])).toEqual([
      ['pinned', 'closed'],
      ['idle', 'open'],
      ['ended', 'closed'],
    ]);
  });

  test("the owner's choices are remembered as words; anything else is dropped", () => {
    expect(parseChoices(null)).toEqual({});
    expect(parseChoices('idle:open,busy:closed,ended:maybe,nope:open,idle')).toEqual({
      idle: 'open',
      busy: 'closed',
    });
    expect(choicesWord({ idle: 'open', busy: 'closed' })).toBe('idle:open,busy:closed');
  });
});

describe('the first screen', () => {
  // Cards with neither pictures nor words: every row is bare, one height.
  const many = (status: SessionStatus, n: number, from = 0) =>
    Array.from({ length: n }, (_, i) =>
      card(`${status}${i}`, { status, updatedAt: 10_000 - from - i }),
    );
  const board = (sessions: SessionCard[]) => sortEntries(toEntries(sessions, 'sessions'), 'active');
  const row = cardHeight('comfortable', 'bare');
  const gap = CARD_SIZE.comfortable.gap;
  const view = (views: SectionView[]) => views.map((v) => [v.id, v.view, v.shown.length]);
  const at = (room: number, density: Density = 'comfortable') => ({ room, cols: 4, density });
  // Three working, 30 idle (eight rows of four), 80 ended.
  const live = board([...many('busy', 3), ...many('idle', 30, 10), ...many('ended', 80, 50)]);

  test('an untouched quiet section shows as many full rows as fit under the loud ones, at most three', () => {
    // Working takes its heading and one row; Idle then fits three rows and its Show all.
    const room = FLOW.heading + row + FLOW.gap + FLOW.heading + 3 * row + 2 * gap + FLOW.more;
    expect(view(flowView(boardSections(live, {}), at(room)))).toEqual([
      ['busy', 'open', 3],
      ['idle', 'peek', 12],
      ['ended', 'closed', 80],
    ]);
    expect(view(flowView(boardSections(live, {}), at(room - row)))).toEqual([
      ['busy', 'open', 3],
      ['idle', 'peek', 8],
      ['ended', 'closed', 80],
    ]);
  });

  test('space left under Idle goes to Ended the same way', () => {
    expect(view(flowView(boardSections(live, {}), at(2000)))).toEqual([
      ['busy', 'open', 3],
      ['idle', 'peek', 12],
      ['ended', 'peek', 12],
    ]);
  });

  test('with nothing loud, Idle starts the screen', () => {
    const quiet = board([...many('idle', 30), ...many('ended', 80, 50)]);
    const room = FLOW.heading + 3 * row + 2 * gap + FLOW.more + FLOW.gap + FLOW.heading + row / 2;
    expect(view(flowView(boardSections(quiet, {}), at(room)))).toEqual([
      ['idle', 'peek', 12],
      ['ended', 'peek', 4],
    ]);
  });

  test('when the loud sections fill the screen, quiet sections stay closed lines', () => {
    const loud = board([...many('waiting', 12), ...many('busy', 3, 20), ...many('idle', 30, 40)]);
    expect(view(flowView(boardSections(loud, {}), at(500)))).toEqual([
      ['waiting', 'open', 12],
      ['busy', 'open', 3],
      ['idle', 'closed', 30],
    ]);
  });

  test("the owner's choice wins: closed stays a line, open shows everything", () => {
    const views = flowView(boardSections(live, { idle: 'closed', ended: 'open' }), at(2000));
    expect(view(views)).toEqual([
      ['busy', 'open', 3],
      ['idle', 'closed', 30],
      ['ended', 'open', 80],
    ]);
  });

  test('a quiet section small enough to fit whole shows whole, with no Show all', () => {
    const small = board([...many('busy', 3), ...many('idle', 5, 10)]);
    expect(view(flowView(boardSections(small, {}), at(900)))).toEqual([
      ['busy', 'open', 3],
      ['idle', 'open', 5],
    ]);
  });

  test('compact rows are shorter, so the same room holds more of them, still at most three', () => {
    expect(flowView(boardSections(live, {}), at(480))[1]?.shown.length).toBe(8);
    expect(flowView(boardSections(live, {}), at(480, 'compact'))[1]?.shown.length).toBe(12);
  });

  test('peekCount: none without half a first row of room, else one to three full rows', () => {
    expect(peekCount([], 900, gap)).toBe(0);
    expect(peekCount([row, row], FLOW.heading + row / 2 - 1, gap)).toBe(0);
    expect(peekCount([row, row], FLOW.heading + row / 2, gap)).toBe(1);
    expect(peekCount([row, row, row, row, row], 5000, gap)).toBe(3);
    expect(peekCount([row, row], 5000, gap)).toBe(2);
  });
});

describe('cardFace', () => {
  const NOTHING = {
    firstPrompt: null,
    prUrl: null,
    branch: null,
    prompts: 0,
    commits: 0,
    files: 0,
    lastMessageAt: null,
  };
  const face = (fields: Partial<SessionCard>, tall = false) => {
    const [entry] = toEntries([card('x', { summary: null, branch: null, ...fields })], 'sessions');
    if (!entry) throw new Error('no entry');
    return cardFace(entry, tall);
  };

  test('nothing to say: no frame', () => {
    expect(face({ activity: null })).toBeNull();
    expect(face({ activity: NOTHING }, true)).toBeNull();
    expect(face({ activity: null, summary: '  ' })).toBeNull();
  });

  test('its words; what it did without any, or beside them in a tall row; else its branch', () => {
    const did = { ...NOTHING, prompts: 2, commits: 1 };
    expect(face({ summary: 'Rounds once', activity: did })).toEqual({
      text: 'Rounds once',
      done: [],
      branch: null,
    });
    expect(face({ summary: 'Rounds once', activity: did }, true)?.done).toEqual([
      '2 prompts',
      '1 commit',
    ]);
    expect(face({ activity: did })?.done).toEqual(['2 prompts', '1 commit']);
    expect(face({ activity: null, branch: 'fix/totals' })).toEqual({
      text: null,
      done: [],
      branch: 'fix/totals',
    });
  });
});

describe('cardRows', () => {
  const entries = toEntries(
    [
      card('a', { updatedAt: 9 }),
      card('b', { updatedAt: 8, covers: ['x'] }),
      card('c', { updatedAt: 7, summary: 'Fixed the footer' }),
      card('d', { updatedAt: 6 }),
      card('e', { updatedAt: 5 }),
    ],
    'sessions',
  );
  const sizes = (rows: CardRow[]) => rows.map((r) => [r.entries.map((e) => e.key), r.size]);

  test('fill rows of the grid in order: tall with pictures in them, short with words, bare with neither', () => {
    expect(sizes(cardRows(entries, 2, 'comfortable'))).toEqual([
      [['s:a', 's:b'], 'tall'],
      [['s:c', 's:d'], 'short'],
      [['s:e'], 'bare'],
    ]);
  });

  test("what a waiting session asks, a ticket's sessions and what a session did count as words", () => {
    const asks = toEntries([card('w', { status: 'waiting' })], 'sessions');
    expect(cardRows(asks, 2, 'comfortable')[0]?.size).toBe('short');
    const ticket = toEntries(
      [card('t1', { ticket: 'T-1' }), card('t2', { ticket: 'T-1' })],
      'tickets',
    );
    expect(cardRows(ticket, 2, 'comfortable')[0]?.size).toBe('short');
    const activity = {
      firstPrompt: null,
      prUrl: null,
      branch: null,
      prompts: 3,
      commits: 0,
      files: 0,
      lastMessageAt: null,
    };
    expect(
      cardRows(toEntries([card('x', { activity })], 'sessions'), 2, 'comfortable')[0]?.size,
    ).toBe('short');
  });

  test('compact rows are all one size', () => {
    expect(cardRows(entries, 4, 'compact').map((r) => r.size)).toEqual(['bare', 'bare']);
  });

  test('one column at least', () => {
    expect(cardRows(entries, 0, 'comfortable')).toHaveLength(5);
  });
});

describe('entryWords', () => {
  test('a summary, else what the session was first asked; never a placeholder', () => {
    const [summary] = toEntries([card('a', { summary: 'Fixed it' })], 'sessions');
    const activity = {
      firstPrompt: 'Start',
      prUrl: null,
      branch: null,
      prompts: 1,
      commits: 0,
      files: 0,
      lastMessageAt: null,
    };
    const [prompt] = toEntries([card('b', { activity })], 'sessions');
    const [nothing] = toEntries([card('c')], 'sessions');
    expect(summary && entryWords(summary)).toBe('Fixed it');
    expect(prompt && entryWords(prompt)).toBe('Start');
    expect(nothing && entryWords(nothing)).toBeNull();
  });
});

describe('countLabel', () => {
  test('counts sessions, and the cards they make when grouping joined some', () => {
    const one = toEntries([card('a')], 'sessions');
    const grouped = toEntries(
      [card('a', { ticket: 'T-1' }), card('b', { ticket: 'T-1' }), card('c')],
      'tickets',
    );
    expect(countLabel(one)).toBe('1 session');
    expect(countLabel(grouped)).toBe('3 sessions in 2 cards');
    expect(sessionCount(grouped)).toBe(3);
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
