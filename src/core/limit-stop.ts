// A session a plan limit stopped (docs/scheduling.md, "After a plan limit"), as plain functions of
// their facts: which entry at a transcript's end is such a stop (through the Agent SDK, which end of
// a turn), whether it is carried on and when, the prompt and its marker. When a limit refuses a
// request, Claude Code writes one API error entry and the session waits until somebody types;
// nothing is read from the screen. The rows are limit-wake.ts, the clock that acts on them
// src/server/limit-carry-on.ts.
import { lastTurn, timeOf } from './after-sleep.ts';
import { MINUTE, type ScheduleWhy } from './schedule.ts';

type Entry = Record<string, unknown>;
const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** Carried on this long after the reset: the endpoint's times can be some seconds early. */
export const AFTER_RESET_MS = MINUTE;
/** A stop whose reset passed longer ago than this, with nothing set for it, is left alone. */
export const RESET_FRESH_MS = 15 * MINUTE;
/** A limit that stops a session again this soon after it was carried on is told, not tried again. */
export const AGAIN_MS = 60 * MINUTE;

/** Claude Code's word for a request a plan limit refused. An open set, as after-sleep.ts's words. */
const LIMIT_ERRORS: readonly string[] = ['usage_limit_reached'];
/** Not a window that resets: money the person has to add. */
const CREDIT_LIMITS: readonly string[] = ['overage'];

/** What stopped it: the error entry, the window it names and when that resets. */
export interface LimitStop {
  /** The error entry's uuid, or its time when it has none: one carry-on per stop. */
  key: string;
  at: number;
  /** The window as Claude Code names it (five_hour, seven_day); null when it does not. */
  window: string | null;
  resetsAt: number | null;
}

/** A reset as Claude Code writes it, seconds since the epoch (milliseconds are taken too). */
function resetOf(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return v < 1e12 ? v * 1000 : v;
}

/**
 * The stop a transcript's end shows: its last turn of the main chain is an API error entry a plan
 * limit caused, by its `quotaLimits` (`status: rejected`, the window, the reset) or its `apiError`.
 * A 429 that names no limit is a busy moment of the API, and a spend or credit limit has no reset
 * to wait for: neither counts.
 */
export function limitStop(entries: readonly unknown[]): LimitStop | null {
  const last = lastTurn(entries);
  if (last?.type !== 'assistant' || last.isApiErrorMessage !== true) return null;
  const quota = isEntry(last.quotaLimits) ? last.quotaLimits : null;
  const named = LIMIT_ERRORS.includes(str(last.apiError) ?? '');
  if (quota?.status !== 'rejected' && !named) return null;
  const at = timeOf(last);
  return at === null ? null : stopBy(quota, str(last.uuid) ?? `at-${at}`, at);
}

/** The stop a refused limit made; null for one of money, which has no reset to wait for. */
function stopBy(limit: Entry | null, key: string, at: number): LimitStop | null {
  const window = str(limit?.rateLimitType);
  if (limit?.errorCode === 'credits_required' || (window && CREDIT_LIMITS.includes(window))) {
    return null;
  }
  return { key, at, window, resetsAt: resetOf(limit?.resetsAt) };
}

/**
 * The same of a session through the Agent SDK, from its stream: a turn ended at `at` with the
 * message `key`, which says a limit refused it, and `limit` is the last `rate_limit_info` that was
 * `rejected`. Null when that one has reset since: what refused the turn was a busy moment.
 */
export function streamStop(limit: unknown, key: string, at: number): LimitStop | null {
  if (!isEntry(limit) || limit.status !== 'rejected') return null;
  const stop = stopBy(limit, key, at);
  return stop?.resetsAt != null && stop.resetsAt <= at ? null : stop;
}

/** Whether a session is carried on: its own switch, else the setting. */
export const carriesOn = (own: boolean | null, setting: boolean): boolean => own ?? setting;

export type LimitVerdict =
  | { do: 'none' }
  /** One wake-up at `at`. */
  | { do: 'wake'; at: number }
  /** Kept as held and told once: the owner's Wake now is what goes on. */
  | { do: 'hold'; why: ScheduleWhy };

/** What is done about a stop that has nothing set for it yet. */
export function decideLimitStop(d: {
  stop: LimitStop;
  on: boolean;
  now: number;
  /** When Vitrine last carried this session on after a limit; null when it did not. */
  carriedAt: number | null;
}): LimitVerdict {
  const { stop, now } = d;
  if (!d.on) return { do: 'none' };
  // Long over: turning the switch on wakes nothing that stopped yesterday.
  const over = stop.resetsAt ?? stop.at;
  if (now - over > RESET_FRESH_MS) return { do: 'none' };
  if (d.carriedAt !== null && stop.at - d.carriedAt < AGAIN_MS) {
    return { do: 'hold', why: 'limit-again' };
  }
  if (stop.resetsAt === null) return { do: 'hold', why: 'no-reset' };
  return { do: 'wake', at: Math.max(now, stop.resetsAt + AFTER_RESET_MS) };
}

/** What its wake-up tells it. */
export const LIMIT_NOTE =
  'The plan limit that stopped you has reset: carry on from where you stopped; check what was done before repeating a step.';
