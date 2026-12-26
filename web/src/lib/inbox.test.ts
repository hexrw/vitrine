import { describe, expect, test } from 'bun:test';
import type { InboxNotification, InboxToast } from '@shared/types';
import {
  appPath,
  filterInbox,
  foldDay,
  groupByDay,
  inboxCounts,
  lineIds,
  namedLines,
  parseInboxSearch,
  senderOfNotice,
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

describe('foldDay: a day’s housekeeping of one kind as one row', () => {
  const day = {
    day: '2026-12-10',
    items: [
      note('a1', at(10, 12), { kind: 'archived' }),
      note('n1', at(10, 11)),
      note('a2', at(10, 10), { kind: 'archived', count: 3 }),
      note('n2', at(10, 9)),
      note('p1', at(10, 8), { kind: 'plugin-update' }),
      note('r1', at(10, 7), { kind: 'resumed', severity: 'warning' }),
      note('r2', at(10, 6), { kind: 'resumed', severity: 'warning' }),
    ],
  };
  const lines = foldDay(day);
  const drawn = lines.map((l) => (l.fold === null ? l.item.id : [l.kind, l.count]));

  test('two or more stand where the newest stood, counting what each holds; the rest as they were', () => {
    expect(drawn).toEqual([['archived', 4], 'n1', 'n2', 'p1', 'r1', 'r2']);
  });

  test('notes, one of a kind and warnings never fold', () => {
    expect(foldDay({ day: day.day, items: day.items.filter((n) => n.id !== 'a2') })).toHaveLength(
      6,
    );
    expect(foldDay({ day: day.day, items: [] })).toEqual([]);
  });

  test('the keys step over a closed fold and into an open one', () => {
    const fold = 'fold:2026-12-10:archived';
    expect(lineIds(lines, new Set())).toEqual([fold, 'n1', 'n2', 'p1', 'r1', 'r2']);
    expect(lineIds(lines, new Set([fold])).slice(0, 4)).toEqual([fold, 'a1', 'a2', 'n1']);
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

describe('a notice several folded into', () => {
  test('its text is one line per notice, each with its own page, then what counts the rest', () => {
    const folded = note('3 held', at(10, 14), {
      count: 4,
      body: 'Held: Cart\nHeld: Docs\nHeld: Api\nand 1 more',
      members: [
        { title: 'Held: Cart', path: '/s/cart' },
        { title: 'Held: Docs', path: null },
        { title: 'Held: Api', path: '//evil.example/x' },
      ],
    });
    expect(namedLines(folded)).toEqual({
      named: [
        { title: 'Held: Cart', path: '/s/cart' },
        { title: 'Held: Docs', path: null },
        { title: 'Held: Api', path: null },
      ],
      rest: 'and 1 more',
    });
  });

  test('all of them named: nothing after them', () => {
    const members = [
      { title: 'A', path: '/todo' },
      { title: 'B', path: '/plugins' },
    ];
    expect(namedLines(note('2', 0, { body: 'A\nB', members }))?.rest).toBeNull();
  });

  test('any other notice, and one from an older server, keeps its text as it is', () => {
    expect(namedLines(note('one', 0, { body: 'A\nB' }))).toBeNull();
    expect(namedLines(note('none', 0, { body: 'A', members: [] }))).toBeNull();
  });
});

describe('the session that sent a notice', () => {
  const cart = { id: 's-cart', label: 'Fix the cart' };
  const about = (id: string): InboxNotification['about'] => ({
    type: 'session',
    id,
    label: id,
    path: `/s/${id}`,
  });

  test('about another session: its name and its page', () => {
    const n = note('sent', 0, { from: 'session', fromSession: cart, about: about('s-docs') });
    expect(senderOfNotice(n)).toEqual({ label: 'Fix the cart', path: '/s/s-cart' });
  });

  test('about itself, from Vitrine or from a session that is gone: none', () => {
    const own = { from: 'session', fromSession: cart, about: about('s-cart') } as const;
    expect(senderOfNotice(note('own', 0, own))).toBeNull();
    expect(senderOfNotice(note('app', 0, { from: 'vitrine', fromSession: null }))).toBeNull();
    expect(senderOfNotice(note('gone', 0, { from: 'session', fromSession: null }))).toBeNull();
  });
});
