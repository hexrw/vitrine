import { describe, expect, test } from 'bun:test';
import type { ActionRecord, CacheStatus, QuestionRecord, TodoItem } from '@shared/types';
import { arrangeTodo, type TodoOrder, urgency, urgencyReason } from './todo-order';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);

interface Fields {
  session?: string;
  question?: boolean;
  /** Minutes since its last change. */
  old?: number;
  waitingUntil?: number;
  /** Its session's cache ends then. */
  cache?: number;
  expiresAt?: number;
  ended?: boolean;
}

const cacheTo = (expiresAt: number): CacheStatus => ({
  refreshedAt: expiresAt - 60 * MIN,
  expiresAt,
  lifetimeMs: 60 * MIN,
  lifetimeFrom: 'usage' as CacheStatus['lifetimeFrom'],
  tokens: 1000,
});

function item(id: string, f: Fields = {}): TodoItem {
  const record = {
    id,
    kind: f.question ? 'question' : 'action',
    state: 'open',
    text: id,
    updatedAt: NOW - (f.old ?? 0) * MIN,
    waitingUntil: f.waitingUntil ?? null,
  } as unknown as ActionRecord | QuestionRecord;
  return {
    record,
    ref: id,
    versions: 1,
    session: {
      id: f.session ?? 's',
      name: f.session ?? 's',
      summary: null,
      status: f.ended ? 'ended' : 'idle',
      project: null,
      projectId: null,
      ticket: null,
      workItemId: null,
      hostedId: null,
      cache: f.cache === undefined ? null : cacheTo(f.cache),
    },
    expiresAt: f.expiresAt ?? NOW + 20 * DAY,
    purgeAt: null,
  };
}

const RANKS: [string, TodoItem, number, RegExp | null][] = [
  [
    'a call waits for the answer',
    item('a', { question: true, waitingUntil: NOW + MIN }),
    0,
    /^waits for you now$/,
  ],
  [
    'the cache ends within the hour',
    item('b', { question: true, cache: NOW + 30 * MIN }),
    1,
    /^cache until \d/,
  ],
  ['expires within three days', item('c', { expiresAt: NOW + 2 * DAY }), 2, /^expires in 2 days$/],
  ['another question', item('d', { question: true }), 3, null],
  ['an action item', item('e'), 4, null],
  ['of a session that has ended', item('f', { ended: true }), 5, null],
  // What does not make a question urgent.
  ['its call gave up waiting', item('g', { question: true, waitingUntil: NOW }), 3, null],
  ['a cache with hours left', item('h', { question: true, cache: NOW + 61 * MIN }), 3, null],
  ['a cache gone already', item('i', { question: true, cache: NOW - MIN }), 3, null],
  ['an action item with a warm cache', item('j', { cache: NOW + 30 * MIN }), 4, null],
  ['ended, and it expires soon', item('k', { ended: true, expiresAt: NOW + DAY }), 2, /tomorrow$/],
];

describe('how urgent an item is', () => {
  for (const [name, it, rank, reason] of RANKS) {
    test(`${rank}: ${name}`, () => {
      expect(urgency(it, NOW).rank).toBe(rank as 0);
      const said = urgencyReason(it, NOW);
      if (reason === null) expect(said).toBeNull();
      else expect(said).toMatch(reason);
    });
  }
});

const arrange = (
  items: TodoItem[],
  over: Partial<Parameters<typeof arrangeTodo>[0]> = {},
): { ids: string[]; groups: string[]; above: number; kept: TodoOrder } => {
  const a = arrangeTodo({
    items,
    by: 'session',
    now: NOW,
    kept: null,
    held: false,
    current: null,
    ...over,
  });
  return {
    ids: a.groups.flatMap((g) => g.items.map((i) => i.record.id)),
    groups: a.groups.map((g) => g.session?.id ?? g.key),
    above: a.above,
    kept: a.kept,
  };
};

describe('the order of the list', () => {
  test('a group stands where its best item does, the newest change first in a rank', () => {
    const { ids, groups } = arrange([
      item('new action', { session: 'one' }),
      item('question', { session: 'two', question: true, old: 50 }),
      item('older action', { session: 'two', old: 90 }),
      item('old action', { session: 'three', old: 60 }),
      item('waits', { session: 'three', question: true, waitingUntil: NOW + MIN, old: 70 }),
      item('late cache', { session: 'four', question: true, cache: NOW + 50 * MIN }),
      item('soon cache', { session: 'five', question: true, cache: NOW + 5 * MIN, old: 9 }),
    ]);
    expect(groups).toEqual(['three', 'five', 'four', 'two', 'one']);
    expect(ids).toEqual([
      'waits',
      'old action',
      'soon cache',
      'late cache',
      'question',
      'older action',
      'new action',
    ]);
  });

  test('Newest first means it: one list by the last change', () => {
    const items = [item('b', { old: 1 }), item('a', { old: 9, question: true }), item('c')];
    expect(arrange(items, { by: 'none' }).ids).toEqual(['c', 'b', 'a']);
  });

  test('the clock alone moves nothing: the order is made as items arrive, change or leave', () => {
    const cold = item('cache', { session: 'one', question: true, cache: NOW + 90 * MIN, old: 9 });
    const plain = item('plain', { session: 'two', question: true });
    const first = arrange([cold, plain]);
    expect(first.ids).toEqual(['plain', 'cache']);
    // An hour on its cache is about to end: nothing arrived, so it stays where it is.
    const later = { now: NOW + 60 * MIN, kept: first.kept };
    expect(arrange([cold, plain], later).ids).toEqual(['plain', 'cache']);
    // One leaves: the list is made again.
    const more = item('more', { session: 'three' });
    const three = arrange([cold, plain, more]);
    expect(three.ids).toEqual(['plain', 'cache', 'more']);
    expect(arrange([cold, plain], { ...later, kept: three.kept }).ids).toEqual(['cache', 'plain']);
  });

  test('while the list is in use its lines keep their places', () => {
    const a = item('a', { session: 'one', question: true });
    const b = item('b', { session: 'two' });
    const { kept } = arrange([a, b]);
    // b turns urgent, and changes: held, it stays under a; let go, it comes first.
    const urgent = item('b', { session: 'two', question: true, waitingUntil: NOW + MIN, old: -1 });
    const held = arrange([a, urgent], { kept, held: true, current: 'a' });
    expect(held.ids).toEqual(['a', 'b']);
    expect(held.above).toBe(0);
    expect(arrange([a, urgent], { kept }).ids).toEqual(['b', 'a']);
  });

  test('held: one that would stand above the current line is counted, one below it joins', () => {
    const a = item('a', { session: 'one', question: true });
    const b = item('b', { session: 'two' });
    const { kept } = arrange([a, b]);
    const above = item('up', { session: 'three', question: true, waitingUntil: NOW + MIN });
    const below = item('down', { session: 'four', ended: true });
    const held = arrange([a, b, above, below], { kept, held: true, current: 'b' });
    expect(held.ids).toEqual(['a', 'b', 'down']);
    expect(held.above).toBe(1);
    // Counted again the next time, and gone from the count once the list is sorted.
    const again = arrange([a, b, above, below], { kept: held.kept, held: true, current: 'b' });
    expect(again.above).toBe(1);
    const sorted = arrange([a, b, above, below], { kept: held.kept });
    expect([sorted.ids[0], sorted.above]).toEqual(['up', 0]);
  });
});
