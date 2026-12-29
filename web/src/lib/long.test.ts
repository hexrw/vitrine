// What a long-living session's page and New session say of its memory (lib/long.ts, lib/long-start.ts).
import { describe, expect, test } from 'bun:test';
import type { LongLesson } from '@shared/types';
import { lessonFacts, lessonMenu } from './long';
import { longRequest, PURPOSE_FROM_PROMPT, purposeOf } from './long-start';

const NOW = Date.UTC(2026, 11, 29, 12);
const lesson = (over: Partial<LongLesson> = {}): LongLesson => ({
  id: 'x',
  ref: 'l4',
  state: 'kept',
  rule: 'Start at most six helpers at once',
  happened: 'twelve made the machine stall',
  when: 'helpers',
  proof: ['v3'],
  count: 1,
  pinned: false,
  hard: false,
  by: 'session',
  loaded: true,
  faded: false,
  why: null,
  seenAt: NOW - 3 * 3_600_000,
  createdAt: NOW,
  updatedAt: NOW,
  versions: 1,
  ...over,
});
const ids = (l: LongLesson) => lessonMenu(l).map((e) => e.id);

describe('a lesson’s menu', () => {
  test('follows its state', () => {
    expect(ids(lesson())).toEqual(['edit', 'pin', 'versions', 'drop']);
    expect(ids(lesson({ pinned: true }))).toEqual(['edit', 'unpin', 'versions', 'drop']);
    expect(ids(lesson({ state: 'candidate' }))).toEqual(['keep', 'edit', 'versions', 'drop']);
    expect(ids(lesson({ state: 'dropped' }))).toEqual(['keep', 'edit', 'versions']);
    expect(ids(lesson({ state: 'merged' }))).toEqual(['versions']);
  });
});

describe('a lesson’s second line', () => {
  test('its moment, its marks, when it was seen, and why it does not come back', () => {
    expect(lessonFacts(lesson({ hard: true }), NOW)).toMatch(
      /^l4 · before starting helpers · hard rule · last seen .*3 ?h/,
    );
    expect(lessonFacts(lesson({ loaded: false }), NOW)).toEndWith('not loaded: no room');
    expect(lessonFacts(lesson({ loaded: false, faded: true }), NOW)).toContain('faded');
    expect(lessonFacts(lesson({ state: 'candidate' }), NOW)).toEndWith('waits for your Keep');
    expect(lessonFacts(lesson({ state: 'dropped', why: 'covered' }), NOW)).toEndWith(
      'dropped: covered',
    );
    expect(lessonFacts(lesson({ state: 'merged', why: 'l9' }), NOW)).toEndWith('merged into l9');
    // A pinned one is the owner's choice, which says more than how often it was seen.
    expect(lessonFacts(lesson({ pinned: true, hard: true }), NOW)).not.toContain('hard rule');
  });
});

describe('New session', () => {
  test('the first prompt is the purpose until one is typed, a long one is not', () => {
    expect(purposeOf(null, ' Keep the shop up ')).toBe('Keep the shop up');
    expect(purposeOf('', 'Keep the shop up')).toBe('');
    expect(purposeOf('Mine', 'Keep the shop up')).toBe('Mine');
    expect(purposeOf(null, 'x'.repeat(PURPOSE_FROM_PROMPT + 1))).toBe('');
  });

  test('says nothing while it is as the setting has it', () => {
    expect(longRequest(null, false, 'Keep it up')).toEqual({});
    expect(longRequest(false, false, 'Keep it up')).toEqual({});
    expect(longRequest(true, false, ' Keep it up ')).toEqual({ long: true, purpose: 'Keep it up' });
    expect(longRequest(true, false, ' ')).toEqual({ long: true });
    expect(longRequest(false, true, 'Keep it up')).toEqual({ long: false });
    expect(longRequest(null, true, 'Keep it up')).toEqual({ purpose: 'Keep it up' });
  });
});
