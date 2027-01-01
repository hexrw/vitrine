import { describe, expect, test } from 'bun:test';
import type { SlotHolder, SlotResponse } from '@shared/types';
import {
  countChoices,
  countReason,
  countSetting,
  countValue,
  historyLine,
  holderFacts,
  keptWords,
  overWords,
  patternLines,
  patternProblem,
  slotCount,
  slotLook,
  slotRole,
  slotRows,
  spanWords,
} from './slot';

const NOW = new Date(2026, 11, 7, 14, 0, 0).getTime();
const MIN = 60_000;

const holder = (over: Partial<SlotHolder> = {}): SlotHolder => ({
  session: 'claude-a',
  name: 'Fix the login',
  hosted: 'hosted-a',
  cwd: '/work/api',
  since: NOW - 12 * MIN,
  lastActive: NOW - MIN,
  keptUntil: null,
  keptForever: false,
  kind: 'build',
  phrase: 'a build',
  command: 'npm run build',
  processes: 0,
  server: false,
  ...over,
});

const view = (over: Partial<SlotResponse> = {}): SlotResponse => ({
  enabled: true,
  now: NOW,
  holder: null,
  queue: [],
  history: [],
  limits: { capMinutes: 180, idleServerMinutes: 15, idleEmptyMinutes: 5, keepMinutes: 120 },
  ...over,
});

const waiter = (session: string, hosted: string | null = null) => ({
  session,
  name: session,
  hosted,
  cwd: null,
  since: NOW - 3 * MIN,
});

describe('the indicator', () => {
  test('off and free: hidden; on and free: free', () => {
    expect(slotLook(undefined, NOW).tone).toBe('off');
    expect(slotLook(view({ enabled: false }), NOW).tone).toBe('off');
    expect(slotLook(view(), NOW)).toEqual({
      tone: 'free',
      short: 'Slot free',
      long: 'Heavy slot: Slot free',
      waiting: 0,
    });
  });

  test('held, with who waits', () => {
    const look = slotLook(view({ holder: holder(), queue: [waiter('b'), waiter('c')] }), NOW);
    expect(look).toEqual({
      tone: 'held',
      short: 'Held by Fix the login',
      long: 'Heavy slot: Held by Fix the login for 12 min, 2 waiting',
      waiting: 2,
    });
  });

  test('kept: until a time, or until released', () => {
    const until = NOW + 2 * 60 * MIN;
    const kept = slotLook(view({ holder: holder({ keptUntil: until }) }), NOW, 'en-GB');
    expect(kept.tone).toBe('kept');
    expect(kept.short).toBe('Kept for Fix the login');
    expect(kept.long).toBe('Heavy slot: Held by Fix the login for 12 min, Kept until 16:00');
    expect(keptWords(holder({ keptUntil: until, keptForever: true }))).toBe('Kept until released');
  });

  test('a hold that outlived turning it off still shows', () => {
    expect(slotLook(view({ enabled: false, holder: holder() }), NOW).tone).toBe('held');
  });
});

describe('a row’s mark', () => {
  const v = view({ holder: holder(), queue: [waiter('claude-x'), waiter('claude-b', 'hosted-b')] });
  test('by its hosted id, or by its Claude session', () => {
    expect(slotRole(v, { id: 'hosted-a', claudeSessionId: null })).toEqual({ role: 'holds' });
    expect(slotRole(v, { id: 'other', claudeSessionId: 'claude-a' })).toEqual({ role: 'holds' });
    expect(slotRole(v, { id: 'hosted-b', claudeSessionId: 'zzz' })).toEqual({
      role: 'waits',
      place: 2,
    });
    expect(slotRole(v, { id: 'none', claudeSessionId: null })).toBeNull();
    expect(slotRole(undefined, { id: 'hosted-a', claudeSessionId: null })).toBeNull();
  });
});

describe('the panel’s words', () => {
  test('the holder’s facts', () => {
    expect(holderFacts(holder(), NOW)).toBe('Held 12 min, for a build');
    expect(holderFacts(holder({ processes: 3, server: true }), NOW)).toBe(
      'Held 12 min, for a build, 3 processes recorded, dev server up',
    );
  });

  test('each kind of event', () => {
    const e = (what: SlotResponse['history'][number]['what'], detail: string | null) =>
      historyLine({ id: 1, at: NOW, what, session: 's', name: 'api', detail });
    expect(e('granted', 'a build')).toBe('api got it for a build');
    expect(e('refused', 'a dev server')).toBe('api was told to wait (a dev server)');
    expect(e('waiting', null)).toBe('api joined the queue');
    expect(e('dropped', 'stopped asking')).toBe('api left the queue: it stopped asking');
    expect(e('released', 'by the owner')).toBe('You released api’s hold');
    expect(e('released', 'by its session')).toBe('api released it');
    expect(e('released', 'its session ended')).toBe('api’s session ended; its hold went with it');
    expect(e('reaped', 'nothing heavy was running for 6m')).toBe(
      'api’s hold ended: nothing heavy was running for 6m',
    );
    expect(e('kept', 'until released')).toBe('api’s hold: kept until released');
    expect(
      historyLine(
        {
          id: 2,
          at: NOW,
          what: 'kept',
          session: 's',
          name: 'api',
          detail: String(NOW + 3_600_000),
        },
        'en-GB',
      ),
    ).toBe('api’s hold: kept until 15:00');
    expect(e('unkept', null)).toBe('api’s hold no longer kept');
  });

  test('spans and patterns', () => {
    expect(spanWords(45_000)).toBe('45 s');
    expect(spanWords(3 * 60 * MIN)).toBe('3 h');
    expect(spanWords(3 * 60 * MIN + 5 * MIN)).toBe('3 h 5 min');
    expect(patternLines(' ^a$ \n\n^b( |$)\n')).toEqual(['^a$', '^b( |$)']);
    expect(patternProblem('^ok$')).toBeNull();
    expect(patternProblem('(oops')).not.toBeNull();
  });
});

describe('several slots', () => {
  const count = (value: number, setting: 'auto' | number = 'auto') => ({
    value,
    setting,
    auto: { value: 3, memoryGb: 64, performanceCores: 12, efficiencyCores: 4 },
    max: 8,
  });
  const second = holder({
    slot: 2,
    session: 'claude-d',
    name: 'Docs',
    hosted: null,
    since: NOW - 3 * MIN,
    keptUntil: NOW + 60 * MIN,
  });
  const two = view({
    holder: holder({ slot: 1 }),
    holders: [holder({ slot: 1 }), second],
    count: count(3),
    queue: [waiter('w')],
  });

  test('the indicator: held of the count, each holder, who waits', () => {
    expect(slotLook(two, NOW, 'en-GB')).toEqual({
      tone: 'held',
      short: '2 of 3 held',
      long: 'Heavy slots: 2 of 3 held: Fix the login for 12 min; Docs for 3 min, Kept until 15:00, 1 waiting',
      waiting: 1,
    });
    expect(slotLook(view({ count: count(3), holders: [] }), NOW)).toMatchObject({
      tone: 'free',
      short: '3 slots free',
      long: 'Heavy slots: 3 slots free',
    });
    // A count of one reads as it always did, with or without the new fields.
    expect(
      slotLook(view({ holder: holder(), holders: [holder()], count: count(1) }), NOW).short,
    ).toBe('Held by Fix the login');
  });

  test('an open session’s bar: how many hold one, of how many', () => {
    expect(slotCount(two)).toBe('2/3');
    expect(slotCount(view({ count: count(3), holders: [] }))).toBe('0/3');
    // An older server, or a count of one: its one holder.
    expect(slotCount(view({ holder: holder() }))).toBe('1/1');
    expect(slotCount(view())).toBe('0/1');
  });

  test('any holder’s row is marked; the panel lists every slot, free ones too', () => {
    expect(slotRole(two, { id: 'x', claudeSessionId: 'claude-d' })).toEqual({ role: 'holds' });
    expect(slotRows(two).map((r) => [r.slot, r.holder?.name ?? null])).toEqual([
      [1, 'Fix the login'],
      [2, 'Docs'],
      [3, null],
    ]);
    // Lowered below what holds: every hold still listed, and said.
    const lowered = view({ holders: [holder({ slot: 1 }), second], count: count(1, 1) });
    expect(slotRows(lowered).map((r) => r.slot)).toEqual([1, 2]);
    expect(overWords(lowered)).toBe(
      '2 sessions hold one, more than 1: nobody is stopped, and no other session gets one until fewer hold.',
    );
    expect(overWords(two)).toBeNull();
  });

  test('the count’s choices, its value and how it came about', () => {
    expect(countChoices(count(3)).slice(0, 3)).toEqual([
      { value: 'auto', label: 'Automatic (3)' },
      { value: '1', label: '1' },
      { value: '2', label: '2' },
    ]);
    expect(countChoices(undefined)).toHaveLength(9);
    expect(countValue(count(2, 2))).toBe('2');
    expect(countValue(count(3))).toBe('auto');
    expect(countSetting('auto')).toBe('auto');
    expect(countSetting('4')).toBe(4);
    expect(countSetting('x')).toBeNull();
    expect(countReason(count(3))).toBe(
      'Worked out from this machine: 64 GB of memory, 12 performance cores. One per 16 GB and per 4 performance cores, whichever gives fewer.',
    );
    expect(countReason(count(2, 2))).toBe('Set by hand; automatic would give 3 here.');
    expect(countReason(undefined)).toBe(
      'Automatic: one until Vitrine has read what this machine has.',
    );
  });
});
