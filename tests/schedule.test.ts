// The scheduler's decisions as plain functions (src/core/schedule.ts) and the time parser
// (src/shared/when.ts), each against an injected clock: durations and times as typed, the caps a
// new wake-up meets, the context rule's table, what a due entry does at a tick, lateness after the
// Mac slept, the clock's gaps, the marker.
process.env.TZ = 'Europe/Prague';

import { describe, expect, test } from 'bun:test';
import {
  clockGap,
  coldCost,
  DAY,
  type DueInput,
  type DueSession,
  decide,
  lateness,
  MINUTE,
  markerId,
  newWakeRefusal,
  type PlanInput,
  type WakeLimits,
  wakeLimits,
  wakeMarker,
  wakePlan,
} from '../src/core/schedule.ts';
import { parseDuration, parseWhen } from '../src/shared/when.ts';

const HOUR = 60 * MINUTE;
/** Wednesday 16 December 2026, 12:02 local time. */
const NOW = new Date(2026, 11, 16, 12, 2).getTime();
const local = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();

describe('durations', () => {
  test.each([
    ['45m', 45 * MINUTE],
    ['2h', 2 * HOUR],
    ['1d', DAY],
    ['1h30m', 90 * MINUTE],
    ['90s', 90_000],
    [' 2H ', 2 * HOUR],
    ['1d2h', DAY + 2 * HOUR],
    // Unit words in English, with or without a space.
    ['6 minutes', 6 * MINUTE],
    ['1 minute', MINUTE],
    ['10 mins', 10 * MINUTE],
    ['5min', 5 * MINUTE],
    ['2 hours', 2 * HOUR],
    ['1 hour 30 min', 90 * MINUTE],
    ['1 hour and 30 minutes', 90 * MINUTE],
    ['3 hrs', 3 * HOUR],
    ['1hr 15m', 75 * MINUTE],
    ['2 days', 2 * DAY],
    ['1 day', DAY],
    ['1w', 7 * DAY],
    ['2 weeks', 14 * DAY],
    ['1 week 2 days', 9 * DAY],
    ['30 seconds', 30_000],
  ])('%s', (text, ms) => {
    expect(parseDuration(text)).toBe(ms);
  });
  // biome-ignore format: a table
  test.each([
    '', '2', 'h', '30m1h', '1.5h', '-2h', '0m', 'two hours', '2 months', '2 hours 1 day',
    '1 hour 2 hours', '2 hours later', 'hours 2', '2 hours and', 'and 2 hours',
  ])('not %p', (text) => {
    expect(parseDuration(text)).toBeNull();
  });
});

describe('times as typed', () => {
  const at = (text: string) => {
    const w = parseWhen(text, NOW);
    return 'at' in w ? w.at : w.error;
  };
  test.each([
    ['14:00', local(2026, 12, 16, 14)],
    ['9:30', local(2026, 12, 17, 9, 30)],
    ['12:02', local(2026, 12, 17, 12, 2)],
    ['2pm', local(2026, 12, 16, 14)],
    ['12am', local(2026, 12, 17, 0)],
    ['today 18:00', local(2026, 12, 16, 18)],
    ['tomorrow 9', local(2026, 12, 17, 9)],
    ['Tomorrow 9:00', local(2026, 12, 17, 9)],
    ['fri 14:30', local(2026, 12, 18, 14, 30)],
    ['wednesday 13:00', local(2026, 12, 16, 13)],
    ['wed 11:00', local(2026, 12, 23, 11)],
    ['17 dec 10:00', local(2026, 12, 17, 10)],
    ['dec 17 10:00', local(2026, 12, 17, 10)],
    ['1 dec 10:00', local(2027, 12, 1, 10)],
    ['3 jan 2027 8:15', local(2027, 1, 3, 8, 15)],
    ['2026-12-17 09:00', local(2026, 12, 17, 9)],
    ['2026-12-17T09:00', local(2026, 12, 17, 9)],
    ['2026-12-17T09:00:00Z', Date.UTC(2026, 11, 17, 9)],
    ['in 2h', NOW + 2 * HOUR],
    ['in 6 minutes', NOW + 6 * MINUTE],
    ['in 1 hour 30 min', NOW + 90 * MINUTE],
    ['in 2 days', NOW + 2 * DAY],
  ])('%s', (text, ms) => {
    expect(at(text)).toBe(ms);
  });

  test('a time a daylight saving change skips runs at the first valid time after it', () => {
    // 28 Mar 2027: Prague's clocks go from 02:00 to 03:00.
    expect(new Date(at('2027-03-28 02:30') as number).getHours()).toBe(3);
  });

  test.each([
    ['', 'no time given'],
    ['soon', 'not understood'],
    ['today 9:00', 'has passed'],
    ['31 feb 10:00', 'no such date'],
    ['2026-02-30 10:00', 'no such date'],
    ['2026-12-17', 'give a time'],
    ['25:00', 'not understood'],
    ['13pm', 'not understood'],
    ['in two hours', 'not a duration'],
    ['fr 9:00', 'not understood'],
  ])('refuses %p', (text, words) => {
    expect(String(at(text))).toContain(words);
  });
});

const LIMITS: WakeLimits = wakeLimits({});

describe('the caps a new wake-up meets', () => {
  const ask = (over: Partial<Parameters<typeof newWakeRefusal>[0]> = {}, limits = LIMITS) =>
    newWakeRefusal(
      { now: NOW, at: NOW + 2 * HOUR, pending: 0, sessionToday: 0, allToday: 0, chain: 1, ...over },
      limits,
    )?.setting ?? null;

  test('the defaults are the design’s', () => {
    expect(LIMITS).toEqual({
      on: true,
      pendingPerSession: 3,
      perSessionDay: 12,
      perDay: 40,
      minMs: 5 * MINUTE,
      maxMs: 30 * DAY,
      chainMax: 5,
      spendUsd: 5,
      daySpendUsd: 25,
      atOnce: 3,
      startsPer10Min: 6,
    });
  });

  test('each cap, by its setting', () => {
    expect(ask()).toBeNull();
    expect(ask({}, { ...LIMITS, on: false })).toBe('schedulerRuns');
    expect(ask({ at: NOW + 4 * MINUTE })).toBe('wakeMinMinutes');
    expect(ask({ at: NOW + 5 * MINUTE })).toBeNull();
    expect(ask({ at: NOW + 31 * DAY })).toBe('wakeMaxDays');
    expect(ask({ pending: 3 })).toBe('wakePendingPerSession');
    expect(ask({ pending: 2 })).toBeNull();
    expect(ask({ sessionToday: 12 })).toBe('wakePerSessionDay');
    expect(ask({ allToday: 40 })).toBe('wakePerDay');
    expect(ask({ chain: 6 })).toBe('wakeChainMax');
    expect(ask({ chain: 5 })).toBeNull();
  });

  test('a refusal says why in words', () => {
    const r = newWakeRefusal(
      { now: NOW, at: NOW + 2 * HOUR, pending: 3, sessionToday: 3, allToday: 3, chain: 1 },
      LIMITS,
    );
    expect(r?.why).toBe(
      'this session has 3 wake-ups pending, the most a session may have: cancel one first',
    );
  });
});

describe('the context rule', () => {
  const plan = (over: Partial<PlanInput>) =>
    wakePlan({
      delayMs: 2 * HOUR,
      tokens: 100_000,
      lifetimeMs: HOUR,
      cold: { on: true, overTokens: 500_000 },
      asked: null,
      model: 'claude-opus-5-5',
      ...over,
    });
  const UNDER = 412_000;
  const OVER = 612_000;
  const ALIVE = 30 * MINUTE;
  const GONE = 2 * HOUR;

  // context × cache at the wake time × the session's choice: as, sleeps, rereads
  test.each([
    // the defaults
    ['under', ALIVE, null, 'same', false, 0],
    ['under', GONE, null, 'same', true, UNDER],
    ['over', ALIVE, null, 'same', false, 0],
    ['over', GONE, null, 'compacted', true, null],
    ['unknown', GONE, null, 'same', true, null],
    ['unknown', ALIVE, null, 'same', false, 0],
    // the session's choice wins
    ['over', GONE, 'same', 'same', true, OVER],
    ['under', GONE, 'compacted', 'compacted', true, null],
    ['under', ALIVE, 'compacted', 'compacted', false, 0],
    ['under', ALIVE, 'fresh', 'fresh', true, 0],
    ['over', GONE, 'fresh', 'fresh', true, 0],
  ] as const)(
    '%s, cache %p, asked %p: %s, sleeps %p, rereads %p',
    (size, delay, asked, as, sleeps, rereads) => {
      const tokens = size === 'under' ? UNDER : size === 'over' ? OVER : null;
      const p = plan({ tokens, delayMs: delay, asked });
      expect({ as: p.as, sleeps: p.sleeps, rereads: p.rereads }).toEqual({ as, sleeps, rereads });
      expect(p.by).toBe(asked ? 'session' : 'rule');
    },
  );

  test('the cache’s lifetime comes from the session: five minutes makes every wake-up cold', () => {
    expect(plan({ lifetimeMs: 5 * MINUTE, delayMs: 10 * MINUTE }).sleeps).toBe(true);
    expect(plan({ lifetimeMs: null, delayMs: 10 * MINUTE }).warm).toBe(false);
    // a wake just inside the hour still finds it, with a margin for the turn's last reply
    expect(plan({ delayMs: 57 * MINUTE }).warm).toBe(true);
    expect(plan({ delayMs: 59 * MINUTE }).warm).toBe(false);
  });

  test('a context whose cold re-reading costs more than a wake-up may spend counts as over', () => {
    // 412,000 tokens on Fable 5.2 ($8 per million) cold: $6.59, over the $5 a wake-up may spend.
    const fable = plan({ tokens: UNDER, model: 'claude-fable-5-2', spendUsd: 5 });
    expect({ as: fable.as, over: fable.over }).toEqual({ as: 'compacted', over: true });
    expect(plan({ tokens: UNDER, spendUsd: 5 }).as).toBe('same');
  });

  test('with the costly-send rule off, nothing is over the threshold', () => {
    expect(plan({ tokens: OVER, cold: { on: false, overTokens: 500_000 } }).as).toBe('same');
  });

  test('the cost of reading it cold at list price: a one-hour cache write', () => {
    // 412,000 tokens on Opus 5.5 ($4 per million) at twice the input price.
    expect(coldCost(412_000, 'claude-opus-5-5', HOUR)).toBeCloseTo(3.296, 3);
    expect(coldCost(412_000, 'claude-opus-5-5', 5 * MINUTE)).toBeCloseTo(2.06, 3);
    expect(coldCost(412_000, 'no-such-model', HOUR)).toBeNull();
    expect(plan({ tokens: UNDER }).coldUsd).toBeCloseTo(3.296, 3);
  });
});

describe('a due wake-up at a tick', () => {
  const idle: DueSession = {
    gone: false,
    archived: false,
    elsewhere: false,
    running: true,
    status: 'idle',
    draft: false,
  };
  const due = (over: Partial<DueInput> = {}, session: Partial<DueSession> = {}) =>
    decide({
      dueAt: NOW,
      now: NOW + 15_000,
      lateMs: 15 * MINUTE,
      limits: LIMITS,
      session: { ...idle, ...session },
      settled: true,
      daySpent: 0,
      runningNow: 0,
      startedLast10: 0,
      coldUsd: 1,
      ...over,
    });

  test.each([
    ['on time, idle', {}, {}, { do: 'fire', late: false }],
    ['sleeping', {}, { running: false, status: null, draft: null }, { do: 'fire', late: false }],
    ['late inside the window', { now: NOW + 14 * MINUTE }, {}, { do: 'fire', late: false }],
    ['late outside the window', { now: NOW + 3 * HOUR }, {}, { do: 'fire', late: true }],
    ['missed by over a week', { now: NOW + 8 * DAY }, {}, { do: 'hold', why: 'missed' }],
    ['the clock just restarted', { settled: false }, {}, { do: 'wait', why: 'clock' }],
    ['the switch is off', { limits: { ...LIMITS, on: false } }, {}, { do: 'hold', why: 'off' }],
    ['gone', {}, { gone: true }, { do: 'cancel', why: 'gone' }],
    ['archived', {}, { archived: true }, { do: 'cancel', why: 'archived' }],
    [
      'running elsewhere',
      {},
      { elsewhere: true, running: false },
      { do: 'hold', why: 'elsewhere' },
    ],
    ['starting', {}, { status: null }, { do: 'wait', why: 'starting' }],
    ['working', {}, { status: 'busy' }, { do: 'wait', why: 'working' }],
    [
      'working past 30 minutes',
      { now: NOW + 31 * MINUTE },
      { status: 'busy' },
      { do: 'queue', why: 'working' },
    ],
    ['waiting on the owner', {}, { status: 'waiting' }, { do: 'queue', why: 'waits-on-you' }],
    ['holding a draft', {}, { draft: true }, { do: 'wait', why: 'draft' }],
    ['the day’s spend reached', { daySpent: 25 }, {}, { do: 'hold', why: 'day-spend' }],
    [
      're-reading costs more than a wake-up may',
      { coldUsd: 5.5 },
      {},
      { do: 'hold', why: 'wake-spend' },
    ],
    ['warm or unknown cost', { coldUsd: null }, {}, { do: 'fire', late: false }],
    ['three woken sessions work', { runningNow: 3 }, {}, { do: 'wait', why: 'at-once' }],
    ['six went out in ten minutes', { startedLast10: 6 }, {}, { do: 'wait', why: 'starts' }],
    ['this machine under load', { gate: 'load' }, {}, { do: 'wait', why: 'load' }],
    [
      'under load with the day’s spend reached: the owner hears of the spend',
      { gate: 'load', daySpent: 25 },
      {},
      { do: 'hold', why: 'day-spend' },
    ],
  ] as const)('%s', (_name, over, session, verdict) => {
    expect(due(over, session)).toEqual(verdict);
  });

  test('lateness: on time, late, and asked past the 7-day line', () => {
    expect(lateness(NOW, NOW + 15 * MINUTE, 15 * MINUTE)).toBe('on-time');
    expect(lateness(NOW, NOW + 16 * MINUTE, 15 * MINUTE)).toBe('late');
    expect(lateness(NOW, NOW + 7 * DAY + 1, 15 * MINUTE)).toBe('missed');
  });
});

describe('the clock', () => {
  test('two ticks more than two minutes apart: a gap, asleep or down', () => {
    expect(clockGap(null, NOW, NOW - 1000)).toBeNull();
    expect(clockGap(NOW - 15_000, NOW, NOW - HOUR)).toBeNull();
    expect(clockGap(NOW - 3 * HOUR, NOW, NOW - DAY)).toEqual({
      from: NOW - 3 * HOUR,
      to: NOW,
      why: 'asleep',
    });
    // The server started after the last tick it recorded: it was down, not the Mac asleep.
    expect(clockGap(NOW - 10 * MINUTE, NOW, NOW - 5_000)?.why).toBe('down');
  });
});

describe('the marker', () => {
  test('a wake-up’s prompt begins with it, and the hook reads the id back', () => {
    const marker = wakeMarker({
      id: 'w-3f2a9c1d',
      createdAt: NOW,
      dueAt: local(2026, 12, 16, 14),
    });
    expect(marker).toBe(
      '[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:00]',
    );
    expect(markerId(`${marker} Check the deploy`)).toBe('w-3f2a9c1d');
    expect(markerId('Check the deploy [Vitrine wake-up w-3f2a9c1d · x]')).toBeNull();
    const entry = { id: 'w-3f2a9c1d', createdAt: NOW, dueAt: NOW + HOUR };
    expect(wakeMarker(entry, 'fresh')).toContain('asked by the session this one continues');
    const branch = wakeMarker(entry, 'branch');
    expect(branch).toContain('asked by the session this one was branched from');
    expect(markerId(`${branch} Check the deploy`)).toBe('w-3f2a9c1d');
  });
});
