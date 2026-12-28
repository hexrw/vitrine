import { describe, expect, test } from 'bun:test';
import type { InboxNotification, InboxResponse } from '@shared/types';
import { type CachedInbox, patchedInbox } from './inbox-cache';

const NOW = new Date(2026, 11, 10, 15, 0).getTime();

const note = (id: string, readAt: number | null = null): InboxNotification => ({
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
  createdAt: NOW,
  latestAt: NOW,
  readAt,
});

const answer = (notifications: InboxNotification[], more = false): InboxResponse => ({
  notifications,
  unread: notifications.filter((n) => n.readAt === null).length,
  now: NOW,
  more,
});

const read = (id: string) => (n: InboxNotification) => (n.id === id ? { ...n, readAt: NOW } : n);
const without = (id: string) => (n: InboxNotification) => (n.id === id ? null : n);

describe('a cached Inbox list changed in place', () => {
  test('one answer stays one answer, its unread counted again', () => {
    const list: CachedInbox = answer([note('a'), note('b'), note('c', 1)], true);
    expect(patchedInbox(list, read('a'))).toEqual({
      ...answer([note('a', NOW), note('b'), note('c', 1)], true),
      unread: 1,
    });
    expect(patchedInbox(list, without('b'))).toEqual(answer([note('a'), note('c', 1)], true));
  });

  test('a found list stays pages: each page changed, their params kept', () => {
    const first = answer([note('a'), note('b')], true);
    const last = answer([note('c'), note('d', 1)]);
    const found: CachedInbox = { pages: [first, last], pageParams: [null, NOW] };
    expect(patchedInbox(found, read('c'))).toEqual({
      pages: [first, answer([note('c', NOW), note('d', 1)])],
      pageParams: [null, NOW],
    });
    expect(patchedInbox(found, without('a'))).toEqual({
      pages: [answer([note('b')], true), last],
      pageParams: [null, NOW],
    });
    // What was cached is not written into: Undo and a refused act put it back.
    expect(found).toEqual({ pages: [first, last], pageParams: [null, NOW] });
    expect(first.notifications).toHaveLength(2);
  });
});
