import { describe, expect, test } from 'bun:test';
import type { AnswerTarget } from '@shared/answers';
import type { TodoItem } from '@shared/types';
import {
  DEFAULT_MAX,
  defaultAnswer,
  defaultLines,
  defaultOf,
  defaultsToast,
  defaultWay,
} from './todo-default';

const NOW = Date.UTC(2026, 11, 7, 12);
const HOUR = 3_600_000;

const item = (id: string, record: Record<string, unknown> = {}): TodoItem =>
  ({
    record: {
      id,
      kind: 'question',
      state: 'open',
      text: `Question ${id}`,
      defaultAction: 'keep the old endpoint',
      ...record,
    },
    session: { id: 's', name: 'Fix the cart', ticket: 'SHOP-42' },
  }) as unknown as TodoItem;

const cache = (left: number) => ({
  refreshedAt: NOW + left - HOUR,
  expiresAt: NOW + left,
  lifetimeMs: HOUR,
  lifetimeFrom: 'usage' as never,
  tokens: 1000,
});
const running: AnswerTarget = { hostedId: 'h', hostedState: 'running', cache: cache(HOUR / 2) };

describe('what is sent', () => {
  test('the default in its own words, a long one cut', () => {
    expect(defaultAnswer('keep the old endpoint')).toBe(
      'Yes, go with your default: keep the old endpoint',
    );
    const long = defaultAnswer('é'.repeat(DEFAULT_MAX + 1));
    expect([...long].length).toBe([...defaultAnswer('')].length + DEFAULT_MAX);
    expect(long.endsWith('…')).toBe(true);
    expect(defaultAnswer('é'.repeat(DEFAULT_MAX)).endsWith('é')).toBe(true);
  });

  test('only an open question with a default has one', () => {
    expect(defaultOf(item('a').record)).toBe('keep the old endpoint');
    expect(defaultOf(item('a', { defaultAction: '  ' }).record)).toBeNull();
    expect(defaultOf(item('a', { defaultAction: null }).record)).toBeNull();
    expect(defaultOf(item('a', { state: 'answered' }).record)).toBeNull();
    expect(defaultOf(item('a', { kind: 'action' }).record)).toBeNull();
  });
});

describe('how it goes: as a typed answer, and never waking a session', () => {
  const plain = item('a').record;
  const waits = item('a', { waitingUntil: NOW + 1 }).record;
  const WAYS: [string, TodoItem['record'], AnswerTarget, 'now' | 'next', boolean][] = [
    ['running, its cache warm', plain, running, 'now', true],
    ['running, its cache gone', plain, { ...running, cache: cache(-1) }, 'next', false],
    ['running, nothing known of its cache', plain, { ...running, cache: null }, 'next', false],
    ['a call waits, its cache gone', waits, { ...running, cache: cache(-1) }, 'next', true],
    [
      'asleep, however fresh its cache',
      plain,
      { ...running, hostedState: 'sleeping' },
      'next',
      false,
    ],
    ['ended', plain, { ...running, hostedState: 'exited' }, 'next', false],
    ['not one Vitrine runs', plain, { hostedId: null }, 'next', false],
    [
      'in another terminal',
      plain,
      { hostedId: 'h', hostedState: 'sleeping', liveElsewhere: true, cache: cache(HOUR / 2) },
      'next',
      false,
    ],
  ];
  for (const [name, record, target, via, atOnce] of WAYS) {
    test(`${name}: ${via}`, () => {
      expect(defaultWay(record, target, NOW)).toEqual({ via, atOnce });
    });
  }
});

test('of several chosen, those with a default are listed, question and default', () => {
  const lines = defaultLines([
    item('a'),
    item('b', { defaultAction: null }),
    item('c', { kind: 'action' }),
    item('d', { defaultAction: 'wait' }),
  ]);
  expect(lines.map((l) => [l.session, l.question, l.words])).toEqual([
    ['SHOP-42 Fix the cart', 'Question a', 'keep the old endpoint'],
    ['SHOP-42 Fix the cart', 'Question d', 'wait'],
  ]);
});

test('the toast after several says which Undo takes back', () => {
  expect(defaultsToast(0, 4).words).toBe('Went with the defaults of 4 questions');
  expect(defaultsToast(1, 0).words).toBe('Went with the default of 1 question');
  expect(defaultsToast(1, 3).note).toBe('1 was sent at once; Undo takes back the other 3');
  expect(defaultsToast(2, 0).note).not.toContain('Undo');
});
