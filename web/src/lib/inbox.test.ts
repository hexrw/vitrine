import { describe, expect, test } from 'bun:test';
import type { InboxNotification, InboxToast } from '@shared/types';
import { marksOf } from './card-mark';
import {
  appPath,
  broughtBack,
  chooseKind,
  dismissedSince,
  filterInbox,
  finishedParts,
  foldQuiet,
  groupByDay,
  groupBySession,
  inboxCounts,
  inboxFind,
  kindChoice,
  kindsOf,
  lineIds,
  namedLines,
  nextView,
  noticeMark,
  noticeOwner,
  noticeSecond,
  parseInboxSearch,
  pictureBy,
  replyBy,
  senderOfNotice,
  sessionOf,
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

  test('with only unread shown, the one read a moment ago keeps its place', () => {
    const ids = (stay: string | null) =>
      filterInbox(LIST, { show: 'unread' }, stay).map((n) => n.id);
    expect(ids('b')).toEqual(['a', 'b', 'c', 'e']);
    expect(ids(null)).toEqual(['a', 'c', 'e']);
  });

  test('the views follow each other, the first after the last', () => {
    expect(nextView('all')).toBe('unread');
    expect(nextView('unread')).toBe('dismissed');
    expect(nextView('dismissed')).toBe('all');
  });

  test('the server is asked for dismissed ones and for words of two characters or more', () => {
    expect(inboxFind({})).toBeNull();
    expect(inboxFind({ show: 'unread', kind: 'done' })).toBeNull();
    expect(inboxFind({ q: 'c' })).toBeNull();
    expect(inboxFind({ show: 'dismissed' })).toEqual({ view: 'dismissed', q: '' });
    // Words alone find dismissed ones too; with a view, that view's.
    expect(inboxFind({ q: 'cart' })).toEqual({ view: 'any', q: 'cart' });
    expect(inboxFind({ show: 'dismissed', q: 'cart' })).toEqual({ view: 'dismissed', q: 'cart' });
    expect(inboxFind({ show: 'unread', q: 'cart' })).toEqual({ view: 'all', q: 'cart' });
  });

  test('the words in the address: trimmed, a number too, at most what the server takes', () => {
    expect(parseInboxSearch({ show: 'dismissed', q: ' cart ' })).toEqual({
      show: 'dismissed',
      q: 'cart',
    });
    expect(parseInboxSearch({ q: 42 })).toEqual({ q: '42' });
    expect(parseInboxSearch({ q: '  ' })).toEqual({});
    expect(parseInboxSearch({ q: 'x'.repeat(300) }).q).toHaveLength(100);
  });

  test('brought back as it was: unread when it was unread until dismissed', () => {
    const back = (readAt: number, dismissedAt: number) =>
      broughtBack({ id: 'a', readAt, dismissedAt });
    expect(back(5, 5)).toEqual({ id: 'a', readAt: null, dismissedAt: null });
    expect(back(3, 5)).toEqual({ id: 'a', readAt: 3, dismissedAt: null });
  });

  test('how many were dismissed since then', () => {
    const list = [
      note('x', 1, { dismissedAt: 50 }),
      note('y', 1, { dismissedAt: 10 }),
      note('z', 1),
    ];
    expect(dismissedSince(list, 20)).toBe(1);
  });

  test('the notice open on a phone is in the address; what is no id is left out', () => {
    expect(parseInboxSearch({ open: '019b-7c_a' })).toEqual({ open: '019b-7c_a' });
    expect(parseInboxSearch({ open: '../x' })).toEqual({});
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

describe('by session', () => {
  const of = (id: string, latestAt: number, sessionId: string | null, label?: string) =>
    note(id, latestAt, {
      sessionId,
      about: label
        ? { type: 'session', id: sessionId ?? '', label, path: `/s/${sessionId}` }
        : null,
    });
  const list = [
    of('own', at(10, 14), null),
    of('d1', at(9, 9), 'docs'),
    of('c1', at(10, 12), 'cart', 'Its old title'),
    of('d2', at(10, 13), 'docs'),
    of('c2', at(8, 9), 'cart'),
    of('x1', at(1, 9), 'gone'),
  ];

  test('the session with the newest notice first, those about none last, order kept in each', () => {
    const groups = groupBySession(list, (id) => (id === 'docs' ? 'Write the docs' : null));
    expect(groups.map((g) => [g.sessionId, g.title, g.items.map((n) => n.id)])).toEqual([
      ['docs', 'Write the docs', ['d2', 'd1']],
      // Not on the board: the title a notice about it carries, else none.
      ['cart', 'Its old title', ['c1', 'c2']],
      ['gone', null, ['x1']],
      [null, null, ['own']],
    ]);
  });

  test('one session’s alone, from the address', () => {
    expect(parseInboxSearch({ session: 'cart', group: 'session' })).toEqual({
      session: 'cart',
      group: 'session',
    });
    expect(parseInboxSearch({ session: '../cart', group: 'kind' })).toEqual({});
    expect(filterInbox(list, { session: 'cart' }).map((n) => n.id)).toEqual(['c1', 'c2']);
    expect(inboxFind({ session: 'cart' })).toBeNull();
    expect(inboxFind({ session: 'cart', q: 'total' })).toEqual({
      view: 'any',
      q: 'total',
      session: 'cart',
    });
  });

  test('muted with the session it is about, else the one that sent it', () => {
    expect(sessionOf(note('a', 0, { sessionId: 'cart' }))).toBe('cart');
    expect(sessionOf(note('b', 0, { fromSession: { id: 'docs', label: 'Docs' } }))).toBe('docs');
    expect(sessionOf(note('c', 0))).toBeNull();
  });
});

describe('a line’s mark and second line', () => {
  test('a cross for a failure, a diamond for another warning, a tick for finished work, else a ring', () => {
    const mark = (kind: string, severity: InboxNotification['severity'] = 'info') =>
      noticeMark({ kind, severity });
    expect(mark('problem', 'warning')).toBe('failed');
    // A failure is one however loud it was sent.
    expect(mark('routine-failed', 'notice')).toBe('failed');
    expect(mark('plan-limit', 'warning')).toBe('waiting');
    expect(mark('resumed', 'warning')).toBe('waiting');
    expect(mark('work-finished')).toBe('done');
    expect(mark('done')).toBe('done');
    expect(mark('note')).toBe('idle');
    // A team made is news: nothing failed, nothing ended, nothing waits.
    expect(mark('team-made')).toBe('idle');
    expect(mark('a-kind-of-a-later-build')).toBe('idle');
  });

  test('the session it is about; its kind where the title names that session, or it is about none', () => {
    const about = { type: 'session' as const, id: 'c1', label: 'Fix the cart', path: '/s/c1' };
    const second = (fields: Partial<InboxNotification>) =>
      noticeSecond(note('CI is red', 0, fields), 'Problem');
    expect(second({ about })).toBe('Fix the cart');
    expect(second({ about, title: '“Docs” typed into “Fix the cart”' })).toBe('Problem');
    expect(second({ about: { ...about, type: 'setting', label: 'Daily limit' } })).toBe('Problem');
    expect(second({})).toBe('Problem');
  });

  test('finished work says what its session said last, when it said something', () => {
    const second = (body: string | null) =>
      noticeSecond(
        note('Fix the cart finished, 34 min', 0, { kind: 'work-finished', body }),
        'Done',
      );
    expect(second('The total is right again.\n3 pictures, PR #12')).toBe(
      'The total is right again.',
    );
    expect(second('3 pictures, PR #12')).toBe('3 pictures, PR #12');
    expect(second(null)).toBe('Done');
  });

  test('with its text open under it, finished work says its kind: the words stand there in full', () => {
    const done = note('Fix the cart finished, 34 min', 0, {
      kind: 'work-finished',
      body: 'The total is right again.',
    });
    expect(noticeSecond(done, 'Finished work', true)).toBe('Finished work');
    const about = { type: 'session' as const, id: 'c1', label: 'Fix the cart', path: '/s/c1' };
    expect(noticeSecond(note('CI is red', 0, { about }), 'Problem', true)).toBe('Fix the cart');
  });
});

describe('finished work, read without opening the session', () => {
  test('its body: what was said, and what was made', () => {
    expect(finishedParts('The total is right.\n3 pictures, 1 video, PR #12')).toEqual({
      said: 'The total is right.',
      made: '3 pictures, 1 video, PR #12',
    });
    expect(finishedParts('MR !7')).toEqual({ said: null, made: 'MR !7' });
    expect(finishedParts('3 pictures show the bug')).toEqual({
      said: '3 pictures show the bug',
      made: null,
    });
    expect(finishedParts(null)).toEqual({ said: null, made: null });
  });

  test('the reply it is about, not one written since', () => {
    const replies = [
      { at: 300, text: 'later' },
      { at: 200, text: 'then' },
      { at: 100, text: 'before' },
    ];
    expect(replyBy(replies, 250)).toBe('then');
    expect(replyBy(replies, 50)).toBeNull();
    expect(replyBy([{ at: null, text: 'undated' }], 50)).toBeNull();
  });

  test('the newest picture by then, or a video that has a still', () => {
    const item = (id: number, kind: 'image' | 'video' | 'note', createdAt: number, keys = {}) => ({
      id,
      kind,
      title: null,
      createdAt,
      thumbKey: null,
      posterKey: null,
      objectKey: `s/${id}`,
      ...keys,
    });
    const items = [
      item(1, 'image', 10, { thumbKey: 's/1-thumb.jpg' }),
      item(2, 'video', 30),
      item(3, 'note', 40),
      item(4, 'video', 20, { posterKey: 's/4.jpg' }),
      item(5, 'image', 90),
    ];
    expect(pictureBy(items, 50)).toMatchObject({ item: { id: 4 }, key: 's/4.jpg' });
    expect(pictureBy(items, 15)?.key).toBe('s/1-thumb.jpg');
    expect(pictureBy(items, 100)).toMatchObject({ item: { id: 5 }, key: 's/5' });
    expect(pictureBy([], 50)).toBeNull();
  });
});

describe('foldQuiet: a group’s quiet notices as one line', () => {
  const read = { readAt: at(10, 13) };
  const items = [
    note('a1', at(10, 12), { kind: 'archived', ...read }),
    note('n1', at(10, 11), read),
    note('a2', at(10, 10), { kind: 'archived', count: 3, ...read }),
    note('fresh', at(10, 9), { kind: 'archived' }),
    note('p1', at(10, 8), { kind: 'plugin-update', ...read }),
    note('r1', at(10, 7), { kind: 'resumed', severity: 'warning', ...read }),
  ];
  const QUIET = ['archived', 'plugin-update', 'resumed'];
  const drawn = (lines: ReturnType<typeof foldQuiet>) =>
    lines.map((l) => (l.fold === null ? l.item.id : l.items.map((n) => n.id)));

  test('the read ones of every quiet kind in one line, the last; a warning and an unread one stay', () => {
    expect(drawn(foldQuiet('today', items, QUIET))).toEqual([
      'n1',
      'fresh',
      'r1',
      ['a1', 'a2', 'p1'],
    ]);
  });

  test('one alone stands as it is, and nothing folds while no kind is quiet', () => {
    expect(drawn(foldQuiet('today', items, ['plugin-update']))).toEqual(items.map((n) => n.id));
    expect(drawn(foldQuiet('today', items, []))).toEqual(items.map((n) => n.id));
    expect(foldQuiet('today', [], QUIET)).toEqual([]);
  });

  test('one read a moment ago keeps its place', () => {
    expect(drawn(foldQuiet('today', items, QUIET, 'a1'))).toEqual([
      'a1',
      'n1',
      'fresh',
      'r1',
      ['a2', 'p1'],
    ]);
  });

  test('the kinds it holds, the most frequent first', () => {
    expect(kindsOf(items)).toEqual([
      { kind: 'archived', count: 3 },
      { kind: 'note', count: 1 },
      { kind: 'plugin-update', count: 1 },
      { kind: 'resumed', count: 1 },
    ]);
  });

  test('the keys step over a closed fold and into an open one', () => {
    const lines = foldQuiet('today', items, QUIET);
    const fold = 'fold:today';
    expect(lineIds(lines, new Set())).toEqual(['n1', 'fresh', 'r1', fold]);
    expect(lineIds(lines, new Set([fold]))).toEqual(['n1', 'fresh', 'r1', fold, 'a1', 'a2', 'p1']);
  });
});

describe('what becomes of a kind: counted, quiet or off', () => {
  const lists = { inboxMuted: ['slept', 'cache'], inboxQuiet: ['slept', 'archived'] };

  test('read from the two lists; in both it is off', () => {
    const of = (kind: string) => kindChoice(kind, lists);
    expect([of('note'), of('archived'), of('cache'), of('slept')]).toEqual([
      'counted',
      'quiet',
      'off',
      'off',
    ]);
  });

  test('chosen, it is in one list at most and the others stay as they were', () => {
    expect(chooseKind('slept', 'quiet', lists)).toEqual({
      inboxMuted: ['cache'],
      inboxQuiet: ['archived', 'slept'],
    });
    expect(chooseKind('slept', 'off', lists)).toEqual({
      inboxMuted: ['cache', 'slept'],
      inboxQuiet: ['archived'],
    });
    expect(chooseKind('archived', 'counted', lists)).toEqual({
      inboxMuted: ['slept', 'cache'],
      inboxQuiet: ['slept'],
    });
    expect(kindChoice('note', chooseKind('note', 'quiet', lists))).toBe('quiet');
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

describe('whose a notice is, as the mark at its left', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
  const shop = { id: 'p1', name: 'shop', forge: null, forgeHost: null, repoPath: null };
  const marks = marksOf(
    [{ id: 'cart', name: 'Fix the cart', cwd: '/x', ticket: null, icon: bug } as never],
    [shop],
  );
  const owner = (fields: Partial<InboxNotification>) =>
    noticeOwner(note('CI is red', 0, fields), marks);

  test('the session it is about, with the icon the board has for it', () => {
    expect(owner({ sessionId: 'cart' })).toEqual({
      icon: bug,
      label: 'Fix the cart',
      seed: 'cart',
    });
  });

  test('a session the board does not hold goes by the name the notice has for it', () => {
    const about = { type: 'session', id: 'old', label: 'Rename the settings', path: null } as const;
    expect(owner({ sessionId: 'old', about })?.label).toBe('Rename the settings');
    expect(owner({ fromSession: { id: 'gone', label: 'Import images' } })).toEqual({
      icon: null,
      label: 'Import images',
      seed: 'gone',
    });
  });

  test('else its project’s; none for Vitrine’s own', () => {
    const about = { type: 'project', id: 'p1', label: 'shop', path: null } as const;
    expect(owner({ about })?.seed).toBe('shop');
    expect(owner({ about: { ...about, type: 'routine' } })).toBeNull();
    expect(owner({})).toBeNull();
  });
});
