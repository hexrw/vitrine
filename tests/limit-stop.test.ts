// A session a plan limit stopped (src/core/limit-stop.ts, docs/scheduling.md "After a plan limit"):
// which entry at the transcript's end is one, whether it is carried on and when, the marker.
import { describe, expect, test } from 'bun:test';
import {
  carriesOn,
  decideLimitStop,
  LIMIT_NOTE,
  type LimitStop,
  limitStop,
} from '../src/core/limit-stop.ts';
import { MINUTE, markerId, wakeMarker } from '../src/core/schedule.ts';

const HOUR = 60 * MINUTE;
const T = new Date(2026, 11, 28, 12, 2).getTime();
const RESET = T + 3 * HOUR;

/** The entry Claude Code ends the transcript with when a limit refuses a request. */
const refused = (over: Record<string, unknown> = {}) => ({
  type: 'assistant',
  uuid: 'e-1',
  isSidechain: false,
  timestamp: new Date(T).toISOString(),
  error: 'rate_limit',
  isApiErrorMessage: true,
  apiErrorStatus: 429,
  quotaLimits: { status: 'rejected', resetsAt: RESET / 1000, rateLimitType: 'five_hour' },
  message: { role: 'assistant', content: [{ type: 'text', text: 'You’ve hit your limit' }] },
  ...over,
});
const prompt = { type: 'user', uuid: 'u-1', isSidechain: false, message: { content: 'go on' } };

describe('which end is a stop', () => {
  test('a refused request: the window and its reset', () => {
    expect(limitStop([prompt, refused(), { type: 'last-prompt' }])).toEqual({
      key: 'e-1',
      at: T,
      window: 'five_hour',
      resetsAt: RESET,
    });
  });

  test('by its error word alone, without the reset', () => {
    const entry = refused({ quotaLimits: {}, apiError: 'usage_limit_reached' });
    expect(limitStop([entry])).toMatchObject({ window: null, resetsAt: null });
  });

  test('not a busy moment, an allowed request, a spend limit, a subagent’s, or an ordinary reply', () => {
    const none = [
      refused({ quotaLimits: undefined }),
      refused({ quotaLimits: { status: 'allowed', resetsAt: RESET / 1000 } }),
      refused({ quotaLimits: { status: 'rejected', rateLimitType: 'overage' } }),
      refused({ quotaLimits: { status: 'rejected', errorCode: 'credits_required' } }),
      refused({ isSidechain: true }),
      refused({ isApiErrorMessage: undefined }),
      refused({ timestamp: undefined }),
    ];
    expect(none.map((e) => limitStop([e]))).toEqual(none.map(() => null));
  });

  test('gone once anything was typed since', () => {
    expect(limitStop([refused(), prompt])).toBeNull();
    expect(limitStop([])).toBeNull();
  });
});

describe('what is done about it', () => {
  const stop: LimitStop = { key: 'e-1', at: T, window: 'five_hour', resetsAt: RESET };
  const decide = (over: Partial<Parameters<typeof decideLimitStop>[0]> = {}) =>
    decideLimitStop({ stop, on: true, now: T + MINUTE, carriedAt: null, ...over });

  test('the session’s own switch wins over the setting', () => {
    expect([carriesOn(null, false), carriesOn(null, true)]).toEqual([false, true]);
    expect([carriesOn(true, false), carriesOn(false, true)]).toEqual([true, false]);
  });

  test('one wake-up a minute after the reset, only where it is on', () => {
    expect(decide()).toEqual({ do: 'wake', at: RESET + MINUTE });
    expect(decide({ on: false })).toEqual({ do: 'none' });
  });

  test('just past the reset: at once; long past it: left alone', () => {
    expect(decide({ now: RESET + 5 * MINUTE })).toEqual({ do: 'wake', at: RESET + 5 * MINUTE });
    expect(decide({ now: RESET + 16 * MINUTE })).toEqual({ do: 'none' });
  });

  test('stopped again within the hour: held, not tried again; later it is', () => {
    expect(decide({ carriedAt: T - 59 * MINUTE })).toEqual({ do: 'hold', why: 'limit-again' });
    expect(decide({ carriedAt: T - 2 * HOUR })).toMatchObject({ do: 'wake' });
  });

  test('no reset known: held, while the stop is fresh', () => {
    const unknown = { ...stop, resetsAt: null };
    expect(decide({ stop: unknown })).toEqual({ do: 'hold', why: 'no-reset' });
    expect(decide({ stop: unknown, now: T + HOUR })).toEqual({ do: 'none' });
  });
});

test('its marker says Vitrine made it, for neither the session nor the owner', () => {
  const marker = wakeMarker({ id: 'w-12ab34cd', createdAt: T, dueAt: RESET + MINUTE, limitAt: T });
  expect(marker).toBe(
    '[Vitrine wake-up w-12ab34cd · made by Vitrine, a plan limit stopped this session at 12:02 · due 15:03]',
  );
  expect(markerId(`${marker} ${LIMIT_NOTE}`)).toBe('w-12ab34cd');
});
