import { describe, expect, test } from 'bun:test';
import type { InboxNotification, InboxToast } from '@shared/types';
import {
  appPath,
  filterInbox,
  groupByDay,
  inboxCounts,
  nextAfterRemoval,
  parseInboxSearch,
  stepTo,
  stripNotices,
  toastKey,
  toastsToShow,
} from './inbox';

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime();
const NOW = at(10, 15);

const note = (
  id: string,
  latestAt: number,
  fields: Partial<InboxNotification> = {},
): InboxNotification => ({
  id,
  kind: 'note',
  title: id,
  body: null,
  severity: 'info',
  about: null,
  sessionId: null,
  from: 'vitrine',
  fromSession: null,
  count: 1,
  createdAt: latestAt,
  latestAt,
  readAt: null,
  ...fields,
});

const LIST = [
  note('a', at(10, 14), { kind: 'problem', severity: 'warning', sessionId: 'cart' }),
  note('b', at(10, 9), { kind: 'plugin-update', readAt: at(10, 10) }),
  note('c', at(9, 18), { kind: 'resumed', severity: 'notice', sessionId: 'cart' }),
  note('d', at(9, 8), { kind: 'problem', severity: 'warning', sessionId: 'cart', readAt: 1 }),
  note('e', at(1, 8), { kind: 'mystery' }),
];

describe('the filters', () => {
  test('read from the address, unknown values left out', () => {
    expect(parseInboxSearch({ show: 'unread', kind: 'problem', severity: 'warning' })).toEqual({
      show: 'unread',
      kind: 'problem',
      severity: 'warning',
    });
    expect(parseInboxSearch({ show: 'read', kind: '<b>', severity: 'loud' })).toEqual({});
  });

  test('unread, one kind, at least a severity', () => {
    const ids = (s: Parameters<typeof filterInbox>[1]) => filterInbox(LIST, s).map((n) => n.id);
    expect(ids({})).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids({ show: 'unread' })).toEqual(['a', 'c', 'e']);
    expect(ids({ kind: 'problem' })).toEqual(['a', 'd']);
    expect(ids({ severity: 'notice' })).toEqual(['a', 'c', 'd']);
    expect(ids({ severity: 'warning', show: 'unread' })).toEqual(['a']);
  });

  test('counts: all, unread, and the kinds in the order Settings lists them', () => {
    expect(inboxCounts(LIST)).toEqual({
      all: 5,
      unread: 3,
      kinds: [
        { kind: 'problem', count: 2 },
        { kind: 'resumed', count: 1 },
        { kind: 'plugin-update', count: 1 },
        { kind: 'mystery', count: 1 },
      ],
    });
  });
});

describe('by day', () => {
  test('newest day first, the order kept inside a day, titles as the day view writes them', () => {
    const days = groupByDay(
      [LIST[2], LIST[0], LIST[4], LIST[1], LIST[3]].flatMap((n) => (n ? [n] : [])),
      NOW,
      'en-GB',
    );
    expect(days.map((d) => [d.title, d.items.map((n) => n.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c', 'd']],
      ['Tuesday 1 December', ['e']],
    ]);
  });
});

describe('the keys', () => {
  const ids = ['a', 'b', 'c'];
  test('j and k move one row, held at the ends; from nowhere j takes the first, k the last', () => {
    expect(stepTo(ids, 'a', 1)).toBe('b');
    expect(stepTo(ids, 'c', 1)).toBe('c');
    expect(stepTo(ids, 'a', -1)).toBe('a');
    expect(stepTo(ids, null, 1)).toBe('a');
    expect(stepTo(ids, 'gone', -1)).toBe('c');
    expect(stepTo([], null, 1)).toBeNull();
  });

  test('after a dismiss the focus goes to the next row, else the one before', () => {
    expect(nextAfterRemoval(ids, 'b')).toBe('c');
    expect(nextAfterRemoval(ids, 'c')).toBe('b');
    expect(nextAfterRemoval(['a'], 'a')).toBeNull();
  });
});

describe('links', () => {
  test('only paths inside the app', () => {
    expect(appPath('/s/abc')).toBe('/s/abc');
    expect(appPath('/settings?q=Daily%20limit')).toBe('/settings?q=Daily%20limit');
    expect(appPath('//evil.example/x')).toBeNull();
    expect(appPath('https://evil.example')).toBeNull();
    expect(appPath('/\\evil.example')).toBeNull();
    expect(appPath(null)).toBeNull();
  });
});

describe('the notice strip', () => {
  test('a session’s unread warnings only, newest first', () => {
    expect(stripNotices(LIST, 'cart').map((n) => n.id)).toEqual(['a']);
    expect(stripNotices(LIST, 'docs')).toEqual([]);
  });
});

describe('toasts', () => {
  const toast = (id: string, latestAt: number): InboxToast => ({
    id,
    kind: 'problem',
    title: id,
    latestAt,
    sessionId: null,
    path: null,
  });
  test('each raise of a warning once, only those since the page opened, none when off', () => {
    const recent = [
      toast('new', NOW),
      toast('older', NOW - 120_000),
      toast('before', NOW - 600_000),
    ];
    const since = NOW - 300_000;
    expect(toastsToShow(recent, new Set(), since, true).map((t) => t.id)).toEqual(['older', 'new']);
    const seen = new Set([toastKey(toast('new', NOW))]);
    expect(toastsToShow(recent, seen, since, true).map((t) => t.id)).toEqual(['older']);
    // Folded again: a new time, a new toast.
    expect(toastsToShow([toast('new', NOW + 1)], seen, since, true)).toHaveLength(1);
    expect(toastsToShow(recent, new Set(), since, false)).toEqual([]);
  });
});
