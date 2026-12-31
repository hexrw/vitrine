// Carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"), as plain functions
// of their facts. When the Mac sleeps while a session is in the middle of a response, Claude Code
// does not carry on after the Mac wakes: it writes one API error entry at the end of the transcript
// and the session waits until somebody types. Here: which entry counts as stopped by sleep (the
// matcher), the transcript's end it is read from, whether the cache is still alive (the wake-up
// plan's own reading, wakePlan), what a tick does for such a session, the prompt typed and its
// marker, and the words of a held one. The rows are after-sleep-store.ts, the clock that acts on it
// src/server/after-sleep.ts. Nothing here reads a file or the store.
import type { AfterSleepChoice, AppSettings } from '../shared/types.ts';
import { sayHere } from './say.ts';
import { DAY, type Gap, MINUTE, type ScheduleWhy, type WakeLimits, wakePlan } from './schedule.ts';

/** Automatic carry-ons a session gets in 24 hours: the Mac may sleep again seconds after a dark wake. */
export const CARRY_ONS_PER_DAY = 3;
/** A connection that failed this soon after a recorded sleep ended counts as stopped by sleep. */
export const AFTER_GAP_MS = 3 * MINUTE;
/** A stop older than this is left alone (a session nobody came back to, a first start after a deploy). */
export const STOP_FRESH_MS = DAY;

/** The setting, its default where unset or unknown. */
export function afterSleepChoice(s: Partial<AppSettings>): AfterSleepChoice {
  return s.afterSleep === 'off' || s.afterSleep === 'always' ? s.afterSleep : 'cache';
}

type Entry = Record<string, unknown>;

const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** An entry's time, ms; null when it has none (last-prompt, ai-title, mode). */
export function timeOf(entry: Entry): number | null {
  const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
  return Number.isFinite(at) ? at : null;
}

/** Is this the user's or the assistant's entry in the main chain (not a subagent's)? */
const isTurn = (e: Entry) =>
  (e.type === 'user' || e.type === 'assistant') && e.isSidechain !== true;

/**
 * The last entry of the main chain that is the user's or the assistant's; null when none. What
 * follows it (system entries, last-prompt, ai-title, mode, a subagent's lines) does not count.
 */
export function lastTurn(entries: readonly unknown[]): Entry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (isEntry(e) && isTurn(e)) return e;
  }
  return null;
}

/**
 * A transcript's end as entries, from the last turn of the main chain to the end of the file; the
 * lines before it are not parsed. `whole`: the text starts at the file's start (else its first
 * line may be cut, and is skipped). Empty when the text holds no turn, or when a line after its
 * last turn does not parse (one being written): an end that cannot be read is no stop.
 */
export function endEntries(text: string, whole: boolean): unknown[] {
  const out: unknown[] = [];
  let end = text.length;
  while (end > 0) {
    const nl = text.lastIndexOf('\n', end - 1);
    if (nl < 0 && !whole) break; // the first line was cut
    const line = text.slice(nl + 1, end).trim();
    end = Math.max(nl, 0);
    if (line.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    out.push(parsed);
    if (isEntry(parsed) && isTurn(parsed)) return out.reverse();
  }
  return [];
}

// ------------------------------------------------------------------ the matcher

/**
 * What Claude Code writes when the Mac slept mid-response, seen with 2.1.337 to 2.1.346. An open
 * set: a field or wording a later Claude Code changes is one line here.
 */
const SLEPT_ERRORS: readonly string[] = ['computer_slept'];
const SLEPT_TEXTS: readonly RegExp[] = [/computer went to sleep mid-response/i];
/** Never carried on, whatever the text says: a plan limit, a login the organization refuses. */
const NEVER: readonly string[] = ['usage_limit_reached', 'oauth_org_not_allowed'];
/** Stopped by sleep only right after a recorded sleep (the network was not back yet). */
const AFTER_WAKE: readonly string[] = ['connection_failed'];
/** The `error` words of a response that broke, not of one the API refused: trying again can help. */
const BROKE: readonly string[] = ['server_error', 'unknown'];

/** The entry was written during a recorded sleep of the Mac, or within three minutes after it. */
function inSleep(entry: Entry, gaps: readonly Gap[]): boolean {
  const at = timeOf(entry);
  return (
    at !== null && gaps.some((g) => g.why === 'asleep' && at >= g.from && at <= g.to + AFTER_GAP_MS)
  );
}

function textOf(entry: Entry): string {
  const message = isEntry(entry.message) ? entry.message : null;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (isEntry(part) && typeof part.text === 'string' ? part.text : ''))
    .join(' ');
}

/**
 * Did the Mac's sleep stop this entry's response? An API error entry of the main chain whose
 * `apiError` says so; a connection that failed during a recorded sleep (`clock_gaps`, asleep) or
 * within three minutes after it; and, for an `apiError` not known here, the text Claude Code
 * shows. A plan limit, a refused login and every other error never count.
 *
 * `sdk`: a session through the Agent SDK. The same Claude Code writes its transcript, so the same
 * entry is expected there, but none cut by a real sleep has been seen. The sleep log decides for it
 * too: a response that broke during a recorded sleep, or within three minutes after it, counts
 * whatever its `apiError` and text say.
 */
export function stoppedBySleep(entry: Entry, gaps: readonly Gap[], sdk = false): boolean {
  if (entry.type !== 'assistant' || entry.isSidechain === true) return false;
  if (entry.isApiErrorMessage !== true) return false;
  const api = str(entry.apiError);
  const error = str(entry.error);
  if ((api && NEVER.includes(api)) || (error && NEVER.includes(error))) return false;
  if (api && SLEPT_ERRORS.includes(api)) return true;
  if (sdk && (error === null || BROKE.includes(error)) && inSleep(entry, gaps)) return true;
  if (api && AFTER_WAKE.includes(api)) return inSleep(entry, gaps);
  const text = textOf(entry);
  return SLEPT_TEXTS.some((re) => re.test(text));
}

/** A stop by sleep: the error entry's key (its uuid), its time and its apiError. */
export interface SleepStop {
  /** The error entry's uuid, or its time when it has none: one carry-on per stop. */
  key: string;
  at: number;
  apiError: string | null;
}

/**
 * The stop a transcript's end shows: its last turn is an error entry the Mac's sleep caused.
 * `sdk`: the session runs through the Agent SDK (stoppedBySleep).
 */
export function sleepStop(
  entries: readonly unknown[],
  gaps: readonly Gap[],
  sdk = false,
): SleepStop | null {
  const last = lastTurn(entries);
  if (!last || !stoppedBySleep(last, gaps, sdk)) return null;
  const at = timeOf(last);
  if (at === null) return null;
  return { key: str(last.uuid) ?? `at-${at}`, at, apiError: str(last.apiError) };
}

// ------------------------------------------------------------------ the cache

export interface CacheReading {
  /** The prompt cache is still alive now: carrying on reads the conversation at the cached price. */
  warm: boolean;
  /** What reading the whole context again with the cache gone costs at list price; null when unknown. */
  coldUsd: number | null;
}

/**
 * Whether the session's prompt cache is alive now, by the wake-up plan's own reading (wakePlan):
 * its lifetime read from the transcript's usage, counted from the last request before the error
 * entry (`refreshedAt`: the error entry is no request), with the plan's margin. Unknown: gone.
 */
export function cacheNow(input: {
  now: number;
  refreshedAt: number | null;
  lifetimeMs: number | null;
  tokens: number | null;
  model: string | null;
}): CacheReading {
  const plan = wakePlan({
    delayMs:
      input.refreshedAt === null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, input.now - input.refreshedAt),
    tokens: input.tokens,
    lifetimeMs: input.lifetimeMs,
    cold: { on: false, overTokens: 0 },
    asked: 'same',
    model: input.model,
  });
  return { warm: plan.warm, coldUsd: plan.coldUsd };
}

// ------------------------------------------------------------------ at a tick

export interface CarryOnInput {
  choice: AfterSleepChoice;
  /** What the transcript's end shows; null when it ends otherwise (the owner typed since). */
  stop: SleepStop | null;
  now: number;
  /** The clock has run steadily since its last gap (the wake-ups' rule). */
  settled: boolean;
  cache: CacheReading;
  limits: WakeLimits;
  session: {
    /** Its Claude session runs in another process: Vitrine does not run it. */
    elsewhere: boolean;
    /** Claude's status by its live file; null before it has one. */
    status: 'busy' | 'idle' | 'waiting' | null;
    /** Its input box holds unsent text; null when not known. */
    draft: boolean | null;
  };
  /** Automatic carry-ons of this session in the last 24 hours. */
  lastDay: number;
  /** A plan limit is hit for the account now. */
  limitHit: boolean;
  /** Scheduled spend today, at list price. */
  daySpent: number;
  /** Woken sessions working now, and deliveries in the last ten minutes. */
  runningNow: number;
  startedLast10: number;
  /** Why nothing may start by itself now (mayStartByItself); absent or null when it may. */
  gate?: ScheduleWhy | null;
}

export type CarryOnVerdict =
  | { do: 'none' }
  | { do: 'wait'; why: ScheduleWhy }
  | { do: 'hold'; why: ScheduleWhy }
  | { do: 'type'; warm: boolean };

/**
 * What a tick does for a hosted session whose transcript may end with a stop by sleep. none: not
 * such a stop, the setting off, or a session Vitrine does not run; wait: tried again at the next
 * tick, nothing stored; hold: stored for the owner's Carry on, with one Inbox notice; type: one
 * prompt now.
 */
export function decideCarryOn(d: CarryOnInput): CarryOnVerdict {
  if (d.choice === 'off' || !d.stop) return { do: 'none' };
  if (d.now - d.stop.at > STOP_FRESH_MS || d.session.elsewhere) return { do: 'none' };
  if (!d.settled) return { do: 'wait', why: 'clock' };
  if (d.session.status === null) return { do: 'wait', why: 'starting' };
  if (d.session.status === 'waiting') return { do: 'wait', why: 'waits-on-you' };
  if (d.session.status === 'busy') return { do: 'wait', why: 'working' };
  if (d.session.draft) return { do: 'wait', why: 'draft' };
  if (d.limitHit) return { do: 'wait', why: 'usage-limit' };
  if (!d.limits.on) return { do: 'hold', why: 'off' };
  if (d.lastDay >= CARRY_ONS_PER_DAY) return { do: 'hold', why: 'carry-ons' };
  if (!d.cache.warm) {
    if (d.choice === 'cache') return { do: 'hold', why: 'cache-gone' };
    if (d.cache.coldUsd !== null && d.cache.coldUsd > d.limits.spendUsd) {
      return { do: 'hold', why: 'wake-spend' };
    }
  }
  if (d.daySpent >= d.limits.daySpendUsd) return { do: 'hold', why: 'day-spend' };
  if (d.gate) return { do: 'wait', why: d.gate };
  if (d.runningNow >= d.limits.atOnce) return { do: 'wait', why: 'at-once' };
  if (d.startedLast10 >= d.limits.startsPer10Min) return { do: 'wait', why: 'starts' };
  return { do: 'type', warm: d.cache.warm };
}

// ------------------------------------------------------------------ the prompt

const two = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

/**
 * In every carry-on's marker, with the word for this computer: what the Enter fix-up looks for in
 * the box. The chat reads both words (web/src/lib/after-sleep.ts).
 */
export const CARRY_ON_MARK = sayHere('the Mac slept mid-response at');

/**
 * The line a carry-on's prompt begins with, so the chat and a reader know it for Vitrine's and
 * never the owner's: `[Vitrine · the Mac slept mid-response at 04:23 · carrying on]`,
 * "the computer" off a Mac.
 */
export function carryOnMarker(stoppedAt: number): string {
  return `[Vitrine · ${CARRY_ON_MARK} ${clock(stoppedAt)} · carrying on]`;
}

export const CARRY_ON_NOTE =
  'Carry on from where you stopped. The last response may be incomplete: check what was already done before repeating a step.';

/** The one prompt a carry-on types. */
export function carryOnPrompt(stoppedAt: number): string {
  return `${carryOnMarker(stoppedAt)} ${CARRY_ON_NOTE}`;
}

// ------------------------------------------------------------------ a held one's words

/** 412,000 → "412k", 1,250,000 → "1.3M". */
export function tokensShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Why a carry-on is held, in the server's words (the Inbox notice); the page has its own. `time`
 * writes the stop's time: the server passes the install's Clock setting (`timeFormat`), as a
 * reminder's notice does; 24 hour when none is given.
 */
export function heldWords(
  why: string | null,
  f: { stoppedAt: number; tokens: number | null; coldUsd: number | null },
  time: (ms: number) => string = clock,
): string {
  const stopped = sayHere(`Stopped when the Mac slept at ${time(f.stoppedAt)}.`);
  const reads =
    f.tokens !== null
      ? `about ${tokensShort(f.tokens)} tokens again${f.coldUsd !== null ? `, about ${usd(f.coldUsd)} at list price` : ''}`
      : 'its whole context again at full price';
  switch (why) {
    case 'cache-gone':
      return `${stopped} Its cache has expired: carrying on reads ${reads}.`;
    case 'wake-spend':
      return `${stopped} Carrying on reads ${reads}, more than a wake-up may spend (Settings, Scheduling).`;
    case 'carry-ons':
      return `${stopped} Vitrine carried it on ${CARRY_ONS_PER_DAY} times in the last 24 hours, the most it does by itself.`;
    case 'off':
      return `${stopped} Scheduling is turned off (Settings, Scheduling).`;
    case 'day-spend':
      return `${stopped} Scheduled work reached its spend for today (Settings, Scheduling).`;
    case 'failed':
      return `${stopped} The session daemon could not type the prompt.`;
    default:
      return stopped;
  }
}
