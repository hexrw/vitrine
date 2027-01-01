// What a long-living session's page and New session say of its memory (lib/long.ts, lib/long-start.ts).
import { describe, expect, test } from 'bun:test';
import type { LongItem, LongKeeping, LongLesson } from '@shared/types';
import {
  digestLessons,
  keepingLine,
  lessonFacts,
  lessonMenu,
  stepFacts,
  stepMenu,
  todayLine,
} from './long';
import { longIds, longRequest, PURPOSE_FROM_PROMPT, purposeOf } from './long-start';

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
    // For every session once, and only where the server knows how.
    const suggested = lesson({ suggested: false });
    expect(ids(suggested)).toEqual(['edit', 'pin', 'suggest', 'versions', 'drop']);
    expect(ids(lesson({ suggested: true }))).not.toContain('suggest');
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

describe('a daily digest', () => {
  test('names its lessons as they are now; one of another day, or another server, none', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => lesson({ id })) as [
      LongLesson,
      LongLesson,
      LongLesson,
    ];
    const digests = [{ at: NOW, from: NOW - 1, learned: ['a'], suggest: ['c', 'gone'] }];
    const memory = { digests, lessons: [a, b, c] };
    expect(digestLessons(memory, NOW + 5).map((x) => [x.lesson.id, x.learned, x.suggest])).toEqual([
      ['a', true, false],
      ['c', false, true],
    ]);
    expect(digestLessons(memory, NOW - 86_400_000)).toEqual([]);
    expect(digestLessons({ lessons: [a] }, NOW)).toEqual([]);
  });

  test('a lesson says whether it helped', () => {
    const helped = { before: 5, since: 0, days: 10, verdict: 'helped' } as const;
    expect(lessonFacts(lesson({ helped, suggested: true }), NOW)).toEndWith(
      'helped: 5 before, 0 since · suggested for every session',
    );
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

describe('what is left to do', () => {
  const step = (over: Partial<LongItem> = {}): LongItem => ({
    id: 'x',
    ref: 'n4',
    text: 'Fix the total',
    state: 'open',
    by: 'session',
    waits: null,
    until: null,
    held: null,
    proof: null,
    why: null,
    createdAt: NOW,
    closedAt: null,
    ...over,
  });
  const keeping = (over: Partial<LongKeeping> = {}): LongKeeping => ({
    state: 'going',
    why: 'just-ended',
    since: NOW,
    pausedAll: false,
    next: [],
    closed: [],
    today: { nudges: 3, nudgesMax: 40, spentUsd: 1.2, dayUsd: 40 },
    bounds: { dayUsd: null, may: [], deploy: [], unwatched: false },
    needsTick: false,
    guarded: true,
    ...over,
  });

  test('a step moves only where there is a place to move to', () => {
    const ids = (place: number, count: number) => stepMenu(place, count).map((e) => e.id);
    expect(ids(1, 1)).toEqual(['done', 'edit', 'drop']);
    expect(ids(1, 3)).toEqual(['done', 'edit', 'later', 'drop']);
    expect(ids(2, 3)).toEqual(['done', 'edit', 'first', 'later', 'drop']);
    expect(ids(3, 3)).toEqual(['done', 'edit', 'first', 'drop']);
  });

  test('its second line says what holds it, and only while it does', () => {
    expect(stepFacts(step(), NOW)).toBe('n4');
    expect(stepFacts(step({ by: 'owner', state: 'doing' }), NOW)).toBe('n4 · yours · started');
    expect(stepFacts(step({ waits: 'q3', held: 'owner' }), NOW)).toBe('n4 · waits for q3');
    expect(stepFacts(step({ waits: 'team:1a2b3c4d', held: 'team' }), NOW)).toBe(
      'n4 · waits for a teammate’s task',
    );
    expect(stepFacts(step({ waits: 'q3', held: null }), NOW)).toBe('n4');
    expect(stepFacts(step({ state: 'done', proof: 'v7' }), NOW)).toBe('n4 · done · v7');
    expect(stepFacts(step({ state: 'dropped', why: 'not needed' }), NOW)).toBe(
      'n4 · dropped: not needed',
    );
  });

  test('how it stands, why, and what it used today', () => {
    expect(keepingLine(keeping())).toBe('Going on: its turn just ended');
    expect(keepingLine(keeping({ state: 'waiting', why: 'quiet' }))).toBe('Waits: quiet hours');
    expect(keepingLine(keeping({ state: 'stopped', why: 'budget' }))).toBe(
      'Stopped: today’s budget is used',
    );
    expect(keepingLine(keeping({ state: 'paused', why: 'paused' }))).toBe('Paused');
    expect(keepingLine(keeping({ state: null, why: null }))).toBe('Not looked at yet');
    // All paused is said first, but a stop of its own keeps its reason.
    expect(keepingLine(keeping({ pausedAll: true }))).toBe('All long-living sessions are paused.');
    expect(keepingLine(keeping({ pausedAll: true, state: 'stopped', why: 'login' }))).toBe(
      'Stopped: Claude Code is not logged in',
    );
    // A reason of a newer server is shown as it is.
    expect(keepingLine(keeping({ state: 'waiting', why: 'too hot' }))).toBe('Waits: too hot');
    expect(todayLine(keeping())).toBe(
      'went on by itself 3 of 40 times today · $1.20 of $40.00 today',
    );
  });
});

test('which sessions of the lists are long-living, by every id a line may name them by', () => {
  const ids = longIds(
    [{ id: 'c1', long: true }, { id: 'c2' }],
    [
      { id: 'h3', claudeSessionId: 'c3', long: { mode: 'long' } },
      { id: 'h4', claudeSessionId: null, long: { mode: 'long' } },
      { id: 'h5', claudeSessionId: 'c5', long: null },
    ],
  );
  expect([...ids].sort()).toEqual(['c1', 'c3', 'h3', 'h4']);
});
