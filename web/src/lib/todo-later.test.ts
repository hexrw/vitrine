import { describe, expect, test } from 'bun:test';
import type { TodoItem } from '@shared/types';
import { canPutOff, laterChoices, laterToast, laterUntil, undoLater } from './todo-later';

/** A local time, so the choices are the ones of this machine's zone. */
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
/** 9 December 2026 is a Wednesday, the 13th a Sunday. */
const WEDNESDAY = at(9, 12);

const item = (id: string, over: Partial<TodoItem> = {}, record: Record<string, unknown> = {}) =>
  ({
    record: { id, kind: 'action', state: 'open', text: `Item ${id}`, ...record },
    session: { hostedId: null },
    ...over,
  }) as unknown as TodoItem;

describe('when an item comes back', () => {
  const args = (now: number, pick = true) => laterChoices(now, pick).map((c) => c.arg);

  test('the choices, a time of the owner’s own last and only where it can be asked', () => {
    expect(args(WEDNESDAY)).toEqual(['1h', 'evening', 'morning', 'monday', 'pick']);
    expect(args(WEDNESDAY, false)).toEqual(['1h', 'evening', 'morning', 'monday']);
  });

  test('no evening once it is there, no Monday on a Sunday, when it is tomorrow', () => {
    expect(args(at(9, 19), false)).toEqual(['1h', 'morning', 'monday']);
    expect(args(at(13, 12), false)).toEqual(['1h', 'evening', 'morning']);
  });

  test('each is a time ahead; a time still to be asked is none', () => {
    expect(laterUntil('1h', WEDNESDAY)).toBe(at(9, 13));
    expect(laterUntil('evening', WEDNESDAY)).toBe(at(9, 18));
    expect(laterUntil('morning', WEDNESDAY)).toBe(at(10, 9));
    expect(laterUntil('monday', WEDNESDAY)).toBe(at(14, 9));
    expect(laterUntil('pick', WEDNESDAY)).toBeNull();
    expect(laterUntil(undefined, WEDNESDAY)).toBeNull();
  });
});

test('an open item can wait, unless its session waits for the answer now', () => {
  expect(canPutOff(item('a'), WEDNESDAY)).toBe(true);
  expect(canPutOff(item('a', {}, { state: 'done' }), WEDNESDAY)).toBe(false);
  const asks = (until: number) => item('q', {}, { kind: 'question', waitingUntil: until });
  expect(canPutOff(asks(WEDNESDAY + 1), WEDNESDAY)).toBe(false);
  expect(canPutOff(asks(WEDNESDAY), WEDNESDAY)).toBe(true);
});

test('the toast: one by its text, several by their number, and what stayed', () => {
  expect(laterToast([item('a')], ['a'], 'Mon 09:00')).toEqual({
    words: 'Put off until Mon 09:00: Item a',
    note: undefined,
  });
  const three = [item('a'), item('b'), item('c')];
  expect(laterToast(three, ['a', 'b'], 'Mon 09:00')).toEqual({
    words: 'Put off until Mon 09:00: 2 items',
    note: '1 stays: its session waits for the answer',
  });
});

test('Undo puts each back where it was: on the list, or away until its own time', () => {
  const items = [
    item('a'),
    item('b', { laterUntil: 5 }),
    item('c', { laterUntil: 5 }),
    item('d', { laterUntil: 7 }),
    item('stayed'),
  ];
  expect(undoLater(items, ['a', 'b', 'c', 'd'])).toEqual({
    back: ['a'],
    later: [
      { until: 5, ids: ['b', 'c'] },
      { until: 7, ids: ['d'] },
    ],
  });
});
