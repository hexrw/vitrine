import { describe, expect, test } from 'bun:test';
import { type NeedsHosted, needsYou } from '@shared/needs-you';
import type {
  ActionRecord,
  QuestionRecord,
  RecordVersion,
  SessionCard,
  TodoItem,
  TodoSession,
} from '@shared/types';
import {
  copyText,
  expiryText,
  filterCounts,
  filterTodo,
  groupTodo,
  historyOf,
  keepSelected,
  parseGroupBy,
  purgeText,
  sessionEnded,
  sessionsToCheck,
  settledText,
  unlistedAsks,
  versionChanges,
} from './todo';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);

const session = (id: string, fields: Partial<TodoSession> = {}): TodoSession => ({
  id,
  name: id,
  summary: null,
  status: 'idle',
  project: null,
  projectId: null,
  ticket: null,
  workItemId: null,
  hostedId: null,
  ...fields,
});

const base = {
  sessionId: 's',
  evidence: [],
  position: 1,
  createdBy: 'agent' as const,
  updatedBy: 'agent' as const,
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: null,
  closedBy: null,
};

const action = (id: string, fields: Partial<ActionRecord> = {}): ActionRecord => ({
  ...base,
  id,
  kind: 'action',
  state: 'open',
  text: `Action ${id}`,
  actionKind: 'manual',
  where: null,
  to: null,
  draft: null,
  why: null,
  key: null,
  ...fields,
});

const question = (id: string, fields: Partial<QuestionRecord> = {}): QuestionRecord => ({
  ...base,
  id,
  kind: 'question',
  state: 'open',
  text: `Question ${id}?`,
  defaultAction: null,
  answer: null,
  ...fields,
});

const item = (record: ActionRecord | QuestionRecord, s: TodoSession): TodoItem => ({
  record,
  ref: record.kind === 'action' ? 'a1' : 'q1',
  versions: 1,
  session: s,
  expiresAt: NOW + 30 * DAY,
  purgeAt: null,
});

const shop = session('cart', {
  project: 'shop',
  projectId: 'p-shop',
  ticket: 'SHOP-42',
  workItemId: 'w42',
});
const shop2 = session('checkout', {
  project: 'shop',
  projectId: 'p-shop',
  ticket: 'SHOP-51',
  workItemId: 'w51',
});
const loose = session('scratch');
const ITEMS = [
  item(action('a', { actionKind: 'comment', draft: 'Thanks!' }), shop),
  item(question('b'), loose),
  item(action('c', { actionKind: 'message' }), shop2),
  item(action('d', { actionKind: 'comment' }), shop2),
];

describe('filtering', () => {
  test('by kind, questions apart; counts leave out what keeps nothing', () => {
    expect(filterTodo(ITEMS, 'all')).toHaveLength(4);
    expect(filterTodo(ITEMS, 'comment').map((i) => i.record.id)).toEqual(['a', 'd']);
    expect(filterTodo(ITEMS, 'question').map((i) => i.record.id)).toEqual(['b']);
    expect(filterTodo(ITEMS, 'review')).toEqual([]);
    expect(filterCounts(ITEMS)).toEqual([
      { filter: 'all', count: 4 },
      { filter: 'comment', count: 2 },
      { filter: 'message', count: 1 },
      { filter: 'question', count: 1 },
    ]);
  });
});

describe('grouping', () => {
  test('one list, newest first, as it comes', () => {
    expect(groupTodo(ITEMS, 'none')).toEqual([{ key: 'all', label: null, items: ITEMS }]);
    expect(groupTodo([], 'none')).toEqual([]);
  });

  test('by session, its title said once, in the order of each session’s newest item', () => {
    const cart = session('s-cart', { givenTitle: 'Fix the cart total', ticket: 'SHOP-42' });
    const search = session('s-search', { givenTitle: 'Search the menu' });
    const items = [item(action('a'), cart), item(action('b'), search), item(question('c'), cart)];
    const groups = groupTodo(items, 'session');
    expect(groups.map((g) => [g.label, g.items.map((i) => i.record.id)])).toEqual([
      ['SHOP-42 Fix the cart total', ['a', 'c']],
      ['Search the menu', ['b']],
    ]);
    expect(groups.map((g) => g.session?.id)).toEqual(['s-cart', 's-search']);
    expect(groupTodo([], 'session')).toEqual([]);
  });

  test('open items start under their session, closed ones newest first; a choice wins', () => {
    expect(parseGroupBy(undefined, 'open')).toBe('session');
    expect(parseGroupBy(undefined, 'closed')).toBe('none');
    expect(parseGroupBy('none', 'open')).toBe('none');
    expect(parseGroupBy('ticket', 'closed')).toBe('ticket');
    expect(parseGroupBy('person', 'open')).toBe('session');
  });

  test('by project, in the order of each group’s newest item, the rest last', () => {
    const groups = groupTodo(ITEMS, 'project');
    expect(groups.map((g) => [g.label, g.items.map((i) => i.record.id)])).toEqual([
      ['shop', ['a', 'c', 'd']],
      ['No project', ['b']],
    ]);
  });

  test('by ticket', () => {
    expect(groupTodo(ITEMS, 'ticket').map((g) => [g.label, g.items.length])).toEqual([
      ['SHOP-42', 1],
      ['SHOP-51', 2],
      ['No ticket', 1],
    ]);
  });
});

describe('copying', () => {
  test('the draft exactly as written, spaces, blank lines and final newline kept', () => {
    const draft = 'Hi Dana,\n\n  the totals:\n\t- 41k\n';
    expect(copyText(action('x', { draft }))).toBe(draft);
    expect(copyText(action('x'))).toBeNull();
    expect(copyText(question('q'))).toBeNull();
  });
});

describe('the clock', () => {
  test('expiry and purge in days', () => {
    expect(expiryText(NOW + 27 * DAY + 5, NOW)).toBe('Expires in 27 days');
    expect(expiryText(NOW + DAY + 5, NOW)).toBe('Expires tomorrow');
    expect(expiryText(NOW + 3_600_000, NOW)).toBe('Expires today');
    expect(expiryText(NOW + 30 * DAY - 60_000, NOW)).toBe('Expires in 30 days');
    expect(expiryText(NOW - 5, NOW)).toBe('Expires at the next cleanup');
    expect(purgeText(NOW + 9 * DAY, NOW)).toBe('Deleted for good in 9 days');
    expect(purgeText(null, NOW)).toBeNull();
  });

  test('sessions waiting for a check: listed newest first', () => {
    const cards = [
      { id: 'old', openActions: 1, checks: { waiting: true, at: 1 } },
      { id: 'new', checks: { waiting: true, at: 5 } },
      { id: 'checked', checks: { waiting: false, at: 9 } },
      { id: 'archived', archived: true, checks: { waiting: true, at: 7 } },
      { id: 'plain' },
    ] as unknown as SessionCard[];
    expect(sessionsToCheck(cards).map((s) => s.id)).toEqual(['new', 'old']);
  });

  test('a selection keeps only what is still listed', () => {
    expect(keepSelected(new Set(['a', 'gone', 'c']), ITEMS)).toEqual(['a', 'c']);
  });
});

describe('versions', () => {
  test('what each version changed, newest first; the first shows what it was made with', () => {
    const v = (n: number, record: ActionRecord): RecordVersion => ({
      n,
      at: NOW + n,
      by: n === 3 ? 'owner' : 'agent',
      sessionId: n === 3 ? null : 's',
      record,
    });
    const first = action('a', {
      text: 'Reply to the review',
      actionKind: 'comment',
      draft: 'Thanks',
    });
    const second = { ...first, draft: 'Thanks, fixed.', where: 'https://example.com/pull/7' };
    const third = { ...second, state: 'done' as const };
    const history = historyOf([v(1, first), v(2, second), v(3, third)]);
    expect(history.map((h) => [h.version.n, h.changes])).toEqual([
      [3, [{ field: 'State', before: 'Open', after: 'Done' }]],
      [
        2,
        [
          { field: 'Where', before: null, after: 'https://example.com/pull/7' },
          { field: 'Draft', before: 'Thanks', after: 'Thanks, fixed.' },
        ],
      ],
      [
        1,
        [
          { field: 'Title', before: null, after: 'Reply to the review' },
          { field: 'State', before: null, after: 'Open' },
          { field: 'Kind', before: null, after: 'Post a comment' },
          { field: 'Draft', before: null, after: 'Thanks' },
        ],
      ],
    ]);
    expect(versionChanges(first, first)).toEqual([]);
  });
});

describe('how it was settled', () => {
  const closed = { closedAt: NOW };
  test('from the record: in Vitrine, in the chat, by the session with why, archived, expired', () => {
    expect(settledText(question('q', { state: 'open' }))).toBeNull();
    expect(
      settledText(question('q', { ...closed, state: 'answered', settledBy: 'owner' }))?.label,
    ).toBe('Answered in Vitrine');
    expect(settledText(question('q', { ...closed, state: 'answered', settledBy: 'chat' }))).toEqual(
      { label: 'Answered in the chat', why: null },
    );
    expect(
      settledText(
        action('a', { ...closed, state: 'dropped', settledBy: 'session', closedWhy: 'not needed' }),
      ),
    ).toEqual({ label: 'Dropped by the session', why: 'not needed' });
    expect(
      settledText(
        action('a', {
          ...closed,
          state: 'dropped',
          settledBy: 'archived',
          closedWhy: 'the session was removed',
        }),
      ),
    ).toEqual({ label: 'Dropped: the session was removed', why: null });
    expect(
      settledText(question('q', { ...closed, state: 'dropped', settledBy: 'archived' }))?.label,
    ).toBe('Dropped: the session was archived');
    expect(
      settledText(question('q', { ...closed, state: 'expired', settledBy: 'system' }))?.label,
    ).toBe('Expired');
  });

  test('from an older server: who closed it', () => {
    expect(settledText(action('a', { ...closed, state: 'done', closedBy: 'owner' }))?.label).toBe(
      'Done in Vitrine',
    );
    expect(settledText(action('a', { ...closed, state: 'done', closedBy: 'agent' }))?.label).toBe(
      'Done by the session',
    );
    expect(settledText(action('a', { ...closed, state: 'done' }))?.label).toBe('Done');
  });

  test('a session has ended when nothing runs it and Vitrine holds it in no sleep', () => {
    expect(sessionEnded({ status: 'ended', hostedState: null })).toBe(true);
    expect(sessionEnded({ status: 'ended', hostedState: 'exited' })).toBe(true);
    expect(sessionEnded({ status: 'ended', hostedState: 'sleeping' })).toBe(false);
    expect(sessionEnded({ status: 'idle', hostedState: null })).toBe(false);
    expect(sessionEnded({})).toBe(false);
  });
});

describe('sessions that ask before Claude has started', () => {
  const hosted = (id: string, fields: Partial<NeedsHosted> = {}) => ({
    id,
    claudeSessionId: null,
    state: 'running' as const,
    status: null,
    dialog: null,
    archivedAt: null,
    ...fields,
  });
  const HOSTED = [
    hosted('trust', { dialog: 'trust' }),
    hosted('shell', { dialog: 'shell' }),
    hosted('listed', { claudeSessionId: 's1', dialog: 'trust' }),
    hosted('works', { claudeSessionId: 's2', status: 'busy' }),
    hosted('archived', { dialog: 'trust', archivedAt: NOW }),
  ];

  test('are listed, but for one whose dialog To do lists already', () => {
    const rows = unlistedAsks(HOSTED, [{ session: { id: 's1' } }]);
    expect(rows.map((s) => s.id)).toEqual(['trust', 'shell']);
  });

  test('with the dialogs make as many rows as the count holds as asking', () => {
    const board = [{ id: 's1', status: 'waiting' }] as unknown as SessionCard[];
    const dialogs = [{ session: { id: 's1' } }];
    expect(dialogs.length + unlistedAsks(HOSTED, dialogs).length).toBe(
      needsYou(board, HOSTED).count,
    );
    // The one session of a first install, waiting on the folder's trust.
    const first = [hosted('trust', { dialog: 'trust' })];
    expect(unlistedAsks(first, []).length).toBe(needsYou([], first).count);
    expect(needsYou([], first).count).toBe(1);
  });
});
