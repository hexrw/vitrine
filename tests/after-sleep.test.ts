// Carrying on after the Mac slept, its rules as plain functions (src/core/after-sleep.ts): the
// decision as a table (each setting, the cache, the session's state, the caps), the matcher (the
// apiError first, the text as a fallback, a failed connection right after a recorded sleep, the
// errors that never count), the transcript's end (trailing entries, a subagent's lines, the
// owner's prompt after the error), the cache read by the wake-up plan, and the prompt's marker.
import { describe, expect, test } from 'bun:test';
import {
  CARRY_ONS_PER_DAY,
  type CarryOnInput,
  cacheNow,
  carryOnMarker,
  carryOnPrompt,
  decideCarryOn,
  endEntries,
  heldWords,
  lastTurn,
  type SleepStop,
  sleepStop,
  stoppedBySleep,
} from '../src/core/after-sleep.ts';
import { CARRY_ON_KIND, runWord } from '../src/core/after-sleep-store.ts';
import { DAY, type Gap, MINUTE, wakeLimits } from '../src/core/schedule.ts';
import { clockText } from '../src/shared/time-format.ts';

const HOUR = 60 * MINUTE;
const T = new Date(2026, 2, 2, 4, 23, 9).getTime();
const iso = (ms: number) => new Date(ms).toISOString();

/** The entry Claude Code writes when the Mac slept mid-response (ids invented). */
const slept = (over: Record<string, unknown> = {}) => ({
  type: 'assistant',
  uuid: 'e-0001',
  isApiErrorMessage: true,
  apiError: 'computer_slept',
  streamCutCause: 'stream_suspended',
  error: 'server_error',
  isSidechain: false,
  timestamp: iso(T),
  message: {
    role: 'assistant',
    model: '<synthetic>',
    stop_reason: 'stop_sequence',
    content: [
      {
        type: 'text',
        text: 'API Error: Your computer went to sleep mid-response. The response above may be incomplete.',
      },
    ],
  },
  ...over,
});
const reply = {
  type: 'assistant',
  uuid: 'a-0001',
  isSidechain: false,
  timestamp: iso(T - MINUTE),
  message: {
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: 'On it' }],
  },
};
const prompt = (at: number) => ({
  type: 'user',
  uuid: 'u-0002',
  isSidechain: false,
  timestamp: iso(at),
  message: { role: 'user', content: 'go on' },
});
const trailing = [
  { type: 'last-prompt', lastPrompt: 'deploy it', sessionId: 'claude-1' },
  { type: 'ai-title', aiTitle: 'Shop deploy', sessionId: 'claude-1' },
  { type: 'mode', mode: 'default', sessionId: 'claude-1' },
  { type: 'system', subtype: 'informational', timestamp: iso(T + 1000), isSidechain: false },
];
const asleep = (from: number, to: number): Gap => ({ from, to, why: 'asleep' });

describe('the matcher', () => {
  test('computer_slept counts; the text alone counts when the apiError is missing or unknown', () => {
    expect(stoppedBySleep(slept(), [])).toBe(true);
    expect(stoppedBySleep(slept({ apiError: undefined }), [])).toBe(true);
    expect(stoppedBySleep(slept({ apiError: 'computer_suspended' }), [])).toBe(true);
  });

  test('every other API error never counts', () => {
    const other = (apiError: string, text: string, over: Record<string, unknown> = {}) =>
      slept({
        apiError,
        message: { role: 'assistant', content: [{ type: 'text', text }] },
        ...over,
      });
    expect(stoppedBySleep(other('usage_limit_reached', 'You have hit your limit'), [])).toBe(false);
    expect(stoppedBySleep(other('connection_failed', 'Can’t reach the API server'), [])).toBe(
      false,
    );
    expect(stoppedBySleep(other('server_overloaded', 'Overloaded'), [])).toBe(false);
    expect(stoppedBySleep(slept({ error: 'oauth_org_not_allowed' }), [])).toBe(false);
    // Even with the sleep's words: a plan limit is never carried on.
    expect(stoppedBySleep(slept({ apiError: 'usage_limit_reached' }), [])).toBe(false);
  });

  test('a failed connection counts inside a recorded sleep and up to 3 minutes after it, not later', () => {
    const failed = (at: number) => slept({ apiError: 'connection_failed', timestamp: iso(at) });
    const gaps = [asleep(T - 8 * HOUR, T)];
    expect(stoppedBySleep(failed(T + MINUTE), gaps)).toBe(true);
    expect(stoppedBySleep(failed(T - HOUR), gaps)).toBe(true);
    expect(stoppedBySleep(failed(T + 3 * MINUTE), gaps)).toBe(true);
    expect(stoppedBySleep(failed(T + 5 * MINUTE), gaps)).toBe(false);
    expect(stoppedBySleep(failed(T + MINUTE), [])).toBe(false);
    const down: Gap = { from: T - 8 * HOUR, to: T, why: 'down' };
    expect(stoppedBySleep(failed(T + MINUTE), [down])).toBe(false);
  });

  test('through the Agent SDK a response that broke during a recorded sleep counts, whatever it says', () => {
    const broke = (at: number, over: Record<string, unknown> = {}) =>
      slept({
        apiError: 'stream_error',
        timestamp: iso(at),
        message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: aborted' }] },
        ...over,
      });
    const gaps = [asleep(T - 8 * HOUR, T)];
    expect(stoppedBySleep(slept(), [], true)).toBe(true);
    expect(stoppedBySleep(broke(T - HOUR), gaps, true)).toBe(true);
    expect(stoppedBySleep(broke(T + MINUTE, { error: undefined }), gaps, true)).toBe(true);
    // Not in a terminal, not outside the sleep, and never what the API refused.
    expect(stoppedBySleep(broke(T - HOUR), gaps)).toBe(false);
    expect(stoppedBySleep(broke(T + 5 * MINUTE), gaps, true)).toBe(false);
    expect(stoppedBySleep(broke(T - HOUR), [], true)).toBe(false);
    for (const error of ['invalid_request', 'authentication_failed', 'rate_limit']) {
      expect(stoppedBySleep(broke(T - HOUR, { error }), gaps, true)).toBe(false);
    }
    const limit = broke(T - HOUR, { apiError: 'usage_limit_reached' });
    expect(stoppedBySleep(limit, gaps, true)).toBe(false);
  });

  test('a subagent’s error, the owner’s entry and a reply are no stop', () => {
    expect(stoppedBySleep(slept({ isSidechain: true }), [])).toBe(false);
    expect(stoppedBySleep(prompt(T), [])).toBe(false);
    expect(stoppedBySleep(reply, [])).toBe(false);
  });
});

describe('the transcript’s end', () => {
  test('the error as the last turn is a stop, keyed by its uuid, with entries after it that have no time', () => {
    const want: SleepStop = { key: 'e-0001', at: T, apiError: 'computer_slept' };
    expect(sleepStop([reply, slept()], [])).toEqual(want);
    expect(sleepStop([reply, slept(), ...trailing], [])).toEqual(want);
    expect(sleepStop([reply, slept({ uuid: undefined })], [])?.key).toBe(`at-${T}`);
  });

  test('the owner typed after the error: no stop', () => {
    expect(sleepStop([reply, slept(), prompt(T + MINUTE)], [])).toBeNull();
    expect(sleepStop([reply, slept(), prompt(T + MINUTE), ...trailing], [])).toBeNull();
  });

  test('a subagent’s error does not count; a subagent’s line after the main error does not hide it', () => {
    expect(sleepStop([reply, slept({ isSidechain: true })], [])).toBeNull();
    const sub = { ...reply, uuid: 'a-0009', isSidechain: true };
    expect(sleepStop([reply, slept(), sub], [])?.key).toBe('e-0001');
    expect(lastTurn([reply, slept(), sub])).toMatchObject({ uuid: 'e-0001' });
  });

  test('the end is parsed from its last turn on; a cut first line is skipped', () => {
    const lines = [reply, slept(), ...trailing].map((e) => JSON.stringify(e)).join('\n');
    const cut = `ble":"cut"}\n${lines}\n`;
    const entries = endEntries(cut, false);
    expect(entries).toHaveLength(1 + trailing.length);
    expect(sleepStop(entries, [])?.key).toBe('e-0001');
    expect(endEntries('{"type":"system"}\nnot json\n', true)).toEqual([]);
    expect(endEntries(`${JSON.stringify(reply)}\n`, true)).toEqual([reply]);
  });

  test('a line after the last turn that does not parse (one being written): no stop', () => {
    const lines = [reply, slept()].map((e) => JSON.stringify(e)).join('\n');
    const writing = `${lines}\n{"type":"user","message":{"ro`;
    expect(endEntries(writing, true)).toEqual([]);
    expect(sleepStop(endEntries(writing, true), [])).toBeNull();
    expect(endEntries(`${lines}\nnot json\n{"type":"system"}\n`, true)).toEqual([]);
  });
});

describe('the cache, by the wake-up plan’s reading', () => {
  const read = (refreshedAt: number | null, lifetimeMs: number | null) =>
    cacheNow({ now: T, refreshedAt, lifetimeMs, tokens: 400_000, model: 'claude-opus-5-5' });

  test('alive while the time since the last request plus the plan’s margin fits in the lifetime', () => {
    expect(read(T - 10 * MINUTE, HOUR).warm).toBe(true);
    expect(read(T - 58 * MINUTE, HOUR).warm).toBe(true);
    expect(read(T - 59 * MINUTE, HOUR).warm).toBe(false);
    expect(read(T - 2 * MINUTE, 5 * MINUTE).warm).toBe(true);
    expect(read(T - 4 * MINUTE, 5 * MINUTE).warm).toBe(false);
    // Nothing says: the API's five minutes; no request at all: gone.
    expect(read(T - 4 * MINUTE, null).warm).toBe(false);
    expect(read(null, HOUR).warm).toBe(false);
  });

  test('what reading it all again costs, at the lifetime’s cache-write price', () => {
    const cold = read(T - 2 * HOUR, HOUR).coldUsd ?? 0;
    expect(cold).toBeGreaterThan(0);
    expect(
      cacheNow({ now: T, refreshedAt: T, lifetimeMs: HOUR, tokens: null, model: null }).coldUsd,
    ).toBeNull();
  });
});

describe('what a tick does', () => {
  const STOP: SleepStop = { key: 'e-0001', at: T, apiError: 'computer_slept' };
  const input = (over: Partial<CarryOnInput> = {}): CarryOnInput => ({
    choice: 'cache',
    stop: STOP,
    now: T + 2 * MINUTE,
    settled: true,
    cache: { warm: true, coldUsd: 3.2 },
    limits: wakeLimits({}),
    session: { elsewhere: false, status: 'idle', draft: false },
    lastDay: 0,
    limitHit: false,
    daySpent: 0,
    runningNow: 0,
    startedLast10: 0,
    ...over,
  });
  const cold = { warm: false, coldUsd: 3.2 };

  const table: [string, Partial<CarryOnInput>, ReturnType<typeof decideCarryOn>][] = [
    ['off: nothing', { choice: 'off' }, { do: 'none' }],
    ['off, cold: nothing', { choice: 'off', cache: cold }, { do: 'none' }],
    ['cache, warm: typed', {}, { do: 'type', warm: true }],
    ['cache, cold: held', { cache: cold }, { do: 'hold', why: 'cache-gone' }],
    ['always, warm: typed', { choice: 'always' }, { do: 'type', warm: true }],
    ['always, cold: typed', { choice: 'always', cache: cold }, { do: 'type', warm: false }],
    [
      'always, cold over the wake-up’s spend: held',
      { choice: 'always', cache: { warm: false, coldUsd: 6 } },
      { do: 'hold', why: 'wake-spend' },
    ],
    [
      'always, cold, cost unknown: typed',
      { choice: 'always', cache: { warm: false, coldUsd: null } },
      { do: 'type', warm: false },
    ],
    ['no stop (another error, the owner typed): nothing', { stop: null }, { do: 'none' }],
    ['a stop over a day old: nothing', { now: T + DAY + MINUTE }, { do: 'none' }],
    [
      'running in another terminal: nothing',
      { session: { elsewhere: true, status: 'idle', draft: false } },
      { do: 'none' },
    ],
    ['the tick that saw a gap: waits', { settled: false }, { do: 'wait', why: 'clock' }],
    [
      'working: waits',
      { session: { elsewhere: false, status: 'busy', draft: false } },
      { do: 'wait', why: 'working' },
    ],
    [
      'a question or a permission prompt: waits',
      { session: { elsewhere: false, status: 'waiting', draft: false } },
      { do: 'wait', why: 'waits-on-you' },
    ],
    [
      'no status yet: waits',
      { session: { elsewhere: false, status: null, draft: null } },
      { do: 'wait', why: 'starting' },
    ],
    [
      'a draft in its box: waits',
      { session: { elsewhere: false, status: 'idle', draft: true } },
      { do: 'wait', why: 'draft' },
    ],
    ['a plan limit hit: waits', { limitHit: true }, { do: 'wait', why: 'usage-limit' }],
    [
      'scheduling off: held',
      { limits: { ...wakeLimits({}), on: false } },
      { do: 'hold', why: 'off' },
    ],
    [
      'the fourth in 24 hours: held',
      { lastDay: CARRY_ONS_PER_DAY },
      { do: 'hold', why: 'carry-ons' },
    ],
    [
      'the third in 24 hours: typed',
      { lastDay: CARRY_ONS_PER_DAY - 1 },
      { do: 'type', warm: true },
    ],
    ['the day’s scheduled spend reached: held', { daySpent: 25 }, { do: 'hold', why: 'day-spend' }],
    ['three woken sessions work: waits', { runningNow: 3 }, { do: 'wait', why: 'at-once' }],
    ['six went out in ten minutes: waits', { startedLast10: 6 }, { do: 'wait', why: 'starts' }],
    ['this machine under load: waits', { gate: 'load' }, { do: 'wait', why: 'load' }],
  ];

  for (const [name, over, want] of table) {
    test(name, () => {
      expect(decideCarryOn(input(over))).toEqual(want);
    });
  }
});

describe('the prompt and a held one’s words', () => {
  test('the marker says it is Vitrine’s and when the Mac slept, in local time', () => {
    expect(carryOnMarker(T)).toBe('[Vitrine · the Mac slept mid-response at 04:23 · carrying on]');
    expect(carryOnPrompt(T)).toBe(
      '[Vitrine · the Mac slept mid-response at 04:23 · carrying on] Carry on from where you stopped. The last response may be incomplete: check what was already done before repeating a step.',
    );
  });

  test('the Inbox’s words for a held one', () => {
    expect(heldWords('cache-gone', { stoppedAt: T, tokens: 412_000, coldUsd: 3.3 })).toBe(
      'Stopped when the Mac slept at 04:23. Its cache has expired: carrying on reads about 412k tokens again, about $3.30 at list price.',
    );
    expect(heldWords('carry-ons', { stoppedAt: T, tokens: null, coldUsd: null })).toBe(
      'Stopped when the Mac slept at 04:23. Vitrine carried it on 3 times in the last 24 hours, the most it does by itself.',
    );
  });

  test('the stop’s time by the install’s Clock setting, as the server passes it', () => {
    expect(
      heldWords('off', { stoppedAt: T, tokens: null, coldUsd: null }, (ms) =>
        clockText(ms, { timeFormat: '12h' }),
      ),
    ).toBe(
      'Stopped when the Mac slept at 4:23 AM. Scheduling is turned off (Settings, Scheduling).',
    );
    expect(
      heldWords('off', { stoppedAt: T, tokens: null, coldUsd: null }, (ms) =>
        clockText(ms, { timeFormat: '24h' }),
      ),
    ).toBe('Stopped when the Mac slept at 04:23. Scheduling is turned off (Settings, Scheduling).');
  });
});

describe('what a run is called', () => {
  test('a carry-on for one after the Mac slept, a wake-up for any other entry', () => {
    expect(runWord(CARRY_ON_KIND)).toBe('carry-on');
    expect(runWord('wake')).toBe('wake-up');
    expect(runWord(undefined)).toBe('wake-up');
  });
});
