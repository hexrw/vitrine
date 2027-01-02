// The scheduler's decisions, as plain functions of their facts and an injected clock
// (docs/scheduling.md): the caps a new wake-up meets, how a session will be woken given its context
// and its prompt cache (the context rule), what a due entry does at a tick, how late counts, the
// clock's gaps, and the marker a wake-up's prompt begins with. The store is schedule-store.ts, the
// command src/cli/wake.ts, the clock src/server/scheduler.ts. Nothing here reads a file or the store.
import type { TicketFacts } from '../shared/ticket-start.ts';
import type { AppSettings } from '../shared/types.ts';
import { DEFAULT_LIFETIME, ONE_HOUR } from './cache.ts';
import { CACHE_WRITE_1H, CACHE_WRITE_5M, priceOf } from './prices.ts';
import { sayHere } from './say.ts';

export const MINUTE = 60_000;
export const DAY = 86_400_000;

// ------------------------------------------------------------------ entries

/**
 * What an entry does when due. wake: types its note into a hosted session (waking it first);
 * notify: an Inbox notification for the owner. Later phases add start (start a session with a
 * prompt) and run (run a command or script); an entry's action is stored with it, so they need
 * no migration.
 */
export type ScheduleAction = 'wake' | 'notify' | 'start' | 'run';

/** active: pending or due; queued: due, rides on the next prompt too; held: waits for the owner. */
export type ScheduleState = 'active' | 'queued' | 'held' | 'done' | 'cancelled';

/**
 * How a session asked to be woken. An open set: a stored value this build does not know is read
 * as same, and a later one needs no migration.
 *   same       the same conversation, as it is
 *   compacted  compacted once the turn that asked ends, the note kept in its handoff
 *   fresh      a new session in the same folder, given the note, the handoff and the card
 *   branch     a branch of the session, copied at the time and given the note; the session itself is
 *              neither woken nor changed. Only ever asked for, never the context rule's choice.
 *   start      a session it wanted to start, held back by the plan's kept share: started at the
 *              time (payload `start`), the one that asked neither woken nor changed. Made by
 *              `vitrine session new` alone, never by --as.
 */
export type WakeAs = 'same' | 'compacted' | 'fresh' | 'branch' | 'start';
/** What `--as` takes. */
export const WAKE_AS: readonly WakeAs[] = ['same', 'compacted', 'fresh', 'branch'];
export const isWakeAs = (value: unknown): value is WakeAs =>
  typeof value === 'string' && (WAKE_AS as readonly string[]).includes(value);

/**
 * Why an entry waits (active), rides on the next prompt (queued), is held for the owner or was
 * cancelled.
 */
export type ScheduleWhy =
  // waiting at a tick
  | 'clock'
  | 'starting'
  | 'working'
  | 'draft'
  | 'at-once'
  | 'starts'
  // this machine is under load (src/core/start-gate.ts)
  | 'load'
  // riding on the next prompt
  | 'waits-on-you'
  // held for the owner
  | 'off'
  | 'missed'
  | 'elsewhere'
  | 'day-spend'
  | 'wake-spend'
  | 'failed'
  // cancelled
  | 'session'
  | 'owner'
  | 'archived'
  | 'removed'
  | 'gone'
  // its session went to another computer, and its wake-ups with it (src/core/move/records.ts)
  | 'moved'
  // a reminder's occurrence passed by the next one before it was done
  | 'passed'
  // a routine's time: its routine paused or edited, its previous run still working, a day's cap
  | 'paused'
  | 'edited'
  | 'previous'
  // a long-living session's own wake-up while a bound of its is reached (paused: it, or all of them)
  | 'bound'
  // its session is in a team that is paused (src/core/teams.ts)
  | 'team-paused'
  | 'day-runs'
  | 'routine-runs'
  // a carry-on after the Mac slept (src/core/after-sleep.ts): waiting while a plan limit is hit;
  // held when its cache expired or after three carry-ons in a day
  | 'usage-limit'
  // the plan's share kept for the owner (src/core/plan-share.ts): waits for the reset
  | 'plan-share'
  // after a plan limit (src/core/limit-stop.ts): it stopped the session again within the hour;
  // when it resets is not known
  | 'limit-again'
  | 'no-reset'
  | 'cache-gone'
  | 'carry-ons'
  // what a session asked for itself (src/core/self-control.ts): a prompt came first; something
  // was left open since; its turn ended too long ago
  | 'prompted'
  | 'left-open'
  | 'late';

/** A wake-up's details, kept as the entry's payload. */
export interface WakePayload {
  as: WakeAs;
  /** Who chose how: the session with --as, or the context rule. */
  by: 'session' | 'rule';
  /** Put the session to sleep once the turn that asked has ended (and its compaction, if any). */
  sleeps: boolean;
  /** When it was put to sleep for this wake-up. */
  slept?: number | null;
  /** The compaction's focus and request, for compacted. */
  focus?: string | null;
  compactRequest?: string | null;
  /** The handoff saved with it (compacted, fresh). */
  handoff?: string | null;
  /** What it saw when asked: the context, the cache's lifetime, the model. */
  tokens?: number | null;
  lifetimeMs?: number | null;
  model?: string | null;
  /** Vitrine made it: the plan limit that stopped the session (its entry, when, the window). */
  limit?: { key: string; at: number; window: string | null };
  /** The session to start, for start. */
  start?: HeldStart;
  /** Until when the plan's kept share holds it, while it waits for that; null when not known. */
  heldUntil?: number | null;
}

/** A session another one asked for while the plan's share was kept: what `create` is given then. */
export interface HeldStart {
  cwd: string;
  title: string | null;
  prompt: string | null;
  resume: string | null;
  model: string | null;
  backing: 'terminal' | 'chat';
  /** Whether it joins its starter's team (src/core/teams.ts, JoinAsk); absent: as the setting says. */
  team?: 'own' | 'none' | null;
  /** The ticket it is for (src/core/tickets/start-ticket.ts); absent from one held by an older build. */
  ticket?: TicketFacts | null;
}

/** A wake-up's id: w- and eight hex digits. */
export const WAKE_ID = /^w-[0-9a-f]{8}$/;
export const newWakeId = (): string => `w-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;

/** How late a wake-up still counts as on time, and the line after which a missed one is asked. */
export const WAKE_LATE_MS = 15 * MINUTE;
export const MISSED_ASK_MS = 7 * DAY;
/** How long a due wake-up waits for a working session before it also rides on its next prompt. */
export const WORKING_WAIT_MS = 30 * MINUTE;
/** Two ticks further apart than this: the clock stopped (the Mac slept, the server was down). */
export const GAP_MS = 2 * MINUTE;
/** The note: one paragraph of plain text, capped like a notification's body. */
export const NOTE_MAX = 2000;

// ------------------------------------------------------------------ limits

export interface WakeLimits {
  /** schedulerRuns: Vitrine wakes sessions by itself. */
  on: boolean;
  pendingPerSession: number;
  perSessionDay: number;
  perDay: number;
  minMs: number;
  maxMs: number;
  chainMax: number;
  /** Spend per wake-up and per day of all scheduled work, at list price. */
  spendUsd: number;
  daySpendUsd: number;
  atOnce: number;
  startsPer10Min: number;
}

/** The limits as the settings say (the registry's defaults where unset). */
export function wakeLimits(s: Partial<AppSettings>): WakeLimits {
  return {
    on: s.schedulerRuns ?? true,
    pendingPerSession: s.wakePendingPerSession ?? 3,
    perSessionDay: s.wakePerSessionDay ?? 12,
    perDay: s.wakePerDay ?? 40,
    minMs: (s.wakeMinMinutes ?? 5) * MINUTE,
    maxMs: (s.wakeMaxDays ?? 30) * DAY,
    chainMax: s.wakeChainMax ?? 5,
    spendUsd: s.wakeSpendUsd ?? 5,
    daySpendUsd: s.scheduledSpendDayUsd ?? 25,
    atOnce: s.scheduledAtOnce ?? 3,
    startsPer10Min: s.scheduledStartsPer10Min ?? 6,
  };
}

/** A refusal: which cap, its setting, and what it says. */
export interface Refusal {
  setting: keyof AppSettings;
  why: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const minutes = (ms: number) => Math.round(ms / MINUTE);

/** The caps a new wake-up meets when asked, in this order; null when it may be set. */
export function newWakeRefusal(
  input: {
    now: number;
    at: number;
    /** This session's wake-ups pending now, with those of its family (pendingInFamily). */
    pending: number;
    /** Wake-ups set today: by this session, by all. */
    sessionToday: number;
    allToday: number;
    /** `pending` and `sessionToday` hold those of the sessions its wake-ups in a branch joined to it. */
    shared?: boolean;
    /** The chain number the new one would have. */
    chain: number;
  },
  limits: WakeLimits,
): Refusal | null {
  if (!limits.on) {
    return {
      setting: 'schedulerRuns',
      why: 'Vitrine does not wake sessions by itself now: the owner turned it off',
    };
  }
  const delay = input.at - input.now;
  if (delay < limits.minMs) {
    return {
      setting: 'wakeMinMinutes',
      why: `the shortest delay is ${plural(minutes(limits.minMs), 'minute')}: for a shorter wait, wait with a background command or the Monitor tool`,
    };
  }
  if (delay > limits.maxMs) {
    return {
      setting: 'wakeMaxDays',
      why: `the furthest a wake-up may be is ${plural(Math.round(limits.maxMs / DAY), 'day')} ahead`,
    };
  }
  // The branches its wake-ups made count as the session itself.
  const joined = input.shared ? ' and those joined to it by a wake-up in a branch' : '';
  if (input.pending >= limits.pendingPerSession) {
    return {
      setting: 'wakePendingPerSession',
      why: `this session${joined} ${joined ? 'have' : 'has'} ${plural(input.pending, 'wake-up')} pending, the most a session may have: ${joined ? 'cancel one of yours, or wait until one has come' : 'cancel one first'}`,
    };
  }
  if (input.sessionToday >= limits.perSessionDay) {
    return {
      setting: 'wakePerSessionDay',
      why: `this session${joined} set ${plural(input.sessionToday, 'wake-up')} today, the most a session may`,
    };
  }
  if (input.allToday >= limits.perDay) {
    return {
      setting: 'wakePerDay',
      why: `all sessions together set ${plural(input.allToday, 'wake-up')} today, the most a day allows`,
    };
  }
  if (input.chain > limits.chainMax) {
    return {
      setting: 'wakeChainMax',
      why: `this would be wake-up ${input.chain} in a row with no word from the owner; the most is ${limits.chainMax}: ask the owner instead (vitrine question)`,
    };
  }
  return null;
}

// ------------------------------------------------------------------ the context rule

/** Slack for the wake to find the cache alive: the turn's last reply refreshes it a little later. */
export const WARM_MARGIN_MS = 2 * MINUTE;

export interface PlanInput {
  delayMs: number;
  /** The session's context now; null when nothing says. */
  tokens: number | null;
  /** Its cache's lifetime (an hour on a subscription, five minutes otherwise); null when unknown. */
  lifetimeMs: number | null;
  /** The costly-send rule: coldSendWarn and coldSendAt. */
  cold: { on: boolean; overTokens: number };
  /** --as, when the session chose. */
  asked: WakeAs | null;
  /** The session's model, for the price; null when unknown. */
  model: string | null;
  /** What one wake-up may spend at list price (wakeSpendUsd); absent: no such cap. */
  spendUsd?: number;
}

export interface WakePlan {
  as: WakeAs;
  by: 'session' | 'rule';
  /** The context is larger than the costly-send threshold (with the rule on). */
  over: boolean;
  /** The cache will still be alive at the wake time, so the session stays up and the wake is cheap. */
  warm: boolean;
  /** Put to sleep once the turn ends: whenever the cache will be gone by then anyway, or fresh. */
  sleeps: boolean;
  /** Tokens the wake reads again at full price; 0 when warm or fresh; null when unknown. */
  rereads: number | null;
  /** What reading the whole context cold costs at list price, as it is now; null when unknown. */
  coldUsd: number | null;
}

/** Reading `tokens` again with the cache gone: a cache write at the lifetime's price. */
export function coldCost(tokens: number, model: string | null, lifetimeMs: number): number | null {
  const price = model ? priceOf(model) : null;
  if (!price) return null;
  const write = lifetimeMs >= ONE_HOUR ? CACHE_WRITE_1H : CACHE_WRITE_5M;
  return (tokens * price.input * write) / 1_000_000;
}

/** Reading `tokens` from a live cache. */
export function warmCost(tokens: number, model: string | null): number | null {
  const price = model ? priceOf(model) : null;
  return price ? (tokens * price.input * price.cacheRead) / 1_000_000 : null;
}

/**
 * How the session will be woken, and what that costs:
 *
 * | context            | cache at the wake time | default   | sleeps |
 * | unknown or under   | alive                  | same      | no     |
 * | unknown or under   | gone                   | same      | yes    |
 * | over the threshold | alive                  | same      | no     |
 * | over the threshold | gone                   | compacted | yes    |
 *
 * A context whose cold re-reading alone would cost more than a wake-up may spend counts as over:
 * woken as it is, it would be held at the time. --as overrides the default. fresh always sleeps the old session. A wake inside the cache's life
 * keeps the session up: nothing to save, it stays warm. Beyond it the session sleeps when its turn
 * ends, since a resumed session reads everything again as a running one with a dead cache does.
 */
export function wakePlan(input: PlanInput): WakePlan {
  const lifetime = input.lifetimeMs && input.lifetimeMs > 0 ? input.lifetimeMs : DEFAULT_LIFETIME;
  const warmPossible = input.delayMs + WARM_MARGIN_MS <= lifetime;
  const coldUsd = input.tokens === null ? null : coldCost(input.tokens, input.model, lifetime);
  const over =
    (input.cold.on && input.tokens !== null && input.tokens > input.cold.overTokens) ||
    (coldUsd !== null && input.spendUsd !== undefined && coldUsd > input.spendUsd);
  const as: WakeAs = input.asked ?? (over && !warmPossible ? 'compacted' : 'same');
  const warm = as !== 'fresh' && warmPossible;
  const rereads = as === 'fresh' || warm ? 0 : as === 'compacted' ? null : (input.tokens ?? null);
  return {
    as,
    by: input.asked ? 'session' : 'rule',
    over,
    warm,
    sleeps: as === 'fresh' || !warmPossible,
    rereads,
    coldUsd,
  };
}

// ------------------------------------------------------------------ at a tick

/** How late a due time is at `now`. */
export function lateness(
  dueAt: number,
  now: number,
  lateMs: number,
): 'on-time' | 'late' | 'missed' {
  const behind = now - dueAt;
  if (behind > MISSED_ASK_MS) return 'missed';
  return behind > lateMs ? 'late' : 'on-time';
}

/** What a tick knows of the session a due wake-up is for. */
export interface DueSession {
  /** No such record any more. */
  gone: boolean;
  archived: boolean;
  /** Its Claude session runs in another process: the daemon would refuse. */
  elsewhere: boolean;
  running: boolean;
  /** Claude's status while it runs; null before it has one. */
  status: 'busy' | 'idle' | 'waiting' | null;
  /** Its input box holds the owner's unsent text; null when not known. */
  draft: boolean | null;
}

export interface DueInput {
  dueAt: number;
  now: number;
  lateMs: number;
  limits: WakeLimits;
  session: DueSession;
  /** The clock has run steadily since its last gap (two ticks a normal interval apart). */
  settled: boolean;
  /** Scheduled spend today, at list price. */
  daySpent: number;
  /** Woken sessions working now, and wake-ups fired in the last ten minutes. */
  runningNow: number;
  startedLast10: number;
  /** What the wake will read again cold, at list price; null when warm or unknown. */
  coldUsd: number | null;
  /** Why nothing may start by itself now (mayStartByItself); absent or null when it may. */
  gate?: ScheduleWhy | null;
}

export type Verdict =
  | { do: 'wait'; why: ScheduleWhy }
  | { do: 'queue'; why: ScheduleWhy }
  | { do: 'hold'; why: ScheduleWhy }
  | { do: 'cancel'; why: ScheduleWhy }
  | { do: 'fire'; late: boolean };

/**
 * What a due wake-up does at this tick. Waiting retries at the next tick; queued also rides on the
 * session's next prompt (the prompt hook), whichever comes first; held waits for the owner (Wake
 * now, Cancel) and tells the Inbox.
 */
export function decide(d: DueInput): Verdict {
  if (!d.settled) return { do: 'wait', why: 'clock' };
  if (d.session.gone) return { do: 'cancel', why: 'gone' };
  if (d.session.archived) return { do: 'cancel', why: 'archived' };
  if (!d.limits.on) return { do: 'hold', why: 'off' };
  const late = lateness(d.dueAt, d.now, d.lateMs);
  if (late === 'missed') return { do: 'hold', why: 'missed' };
  if (d.session.elsewhere) return { do: 'hold', why: 'elsewhere' };
  if (d.session.running) {
    if (d.session.status === null) return { do: 'wait', why: 'starting' };
    if (d.session.status === 'waiting') return { do: 'queue', why: 'waits-on-you' };
    if (d.session.status === 'busy') {
      return d.now - d.dueAt > WORKING_WAIT_MS
        ? { do: 'queue', why: 'working' }
        : { do: 'wait', why: 'working' };
    }
    if (d.session.draft) return { do: 'wait', why: 'draft' };
  }
  if (d.daySpent >= d.limits.daySpendUsd) return { do: 'hold', why: 'day-spend' };
  if (d.coldUsd !== null && d.coldUsd > d.limits.spendUsd) return { do: 'hold', why: 'wake-spend' };
  if (d.gate) return { do: 'wait', why: d.gate };
  if (d.runningNow >= d.limits.atOnce) return { do: 'wait', why: 'at-once' };
  if (d.startedLast10 >= d.limits.startsPer10Min) return { do: 'wait', why: 'starts' };
  return { do: 'fire', late: late === 'late' };
}

const HELD: Partial<Record<ScheduleWhy, string>> = {
  off: 'Scheduling is turned off (Settings, Scheduling).',
  missed: sayHere(
    'It came due more than a week ago, while this Mac slept or Vitrine was not running.',
  ),
  elsewhere: 'The session runs in another terminal, so Vitrine cannot type into it.',
  'day-spend': 'Scheduled work reached its spend for today (Settings, Scheduling).',
  'wake-spend':
    'Reading the session’s context again would cost more than a wake-up may spend (Settings, Scheduling).',
  failed: 'The session daemon could not type the note.',
  'limit-again':
    'A plan limit stopped it again within an hour of carrying on, so Vitrine does not try a second time.',
  'no-reset': 'A plan limit stopped it, and Claude Code did not say when that resets.',
};

/**
 * Why a wake-up is held, in words, for its Inbox notice and its row on To do. `branch`: it asked to
 * be woken in a branch, which could not be made.
 */
export const wakeHeldWords = (why: string | null, branch = false): string =>
  why === 'failed' && branch
    ? 'The branch it asked to be woken in could not be made.'
    : (HELD[why as ScheduleWhy] ?? why ?? '');

/** The setting a held entry's reason names, for the words that say how to change it. */
export const WHY_SETTING: Partial<Record<ScheduleWhy, keyof AppSettings>> = {
  off: 'schedulerRuns',
  'day-spend': 'scheduledSpendDayUsd',
  'wake-spend': 'wakeSpendUsd',
  'cache-gone': 'afterSleep',
  'plan-share': 'planKeepFrom',
  'at-once': 'scheduledAtOnce',
  starts: 'scheduledStartsPer10Min',
  load: 'loadHoldsStarts',
};

// ------------------------------------------------------------------ the clock

export interface Gap {
  from: number;
  to: number;
  /** down: the server was not running (it started since); asleep: it ran, the Mac did not. */
  why: 'asleep' | 'down';
}

/** The gap between the last tick and this one, when the clock stopped; null when it ran on. */
export function clockGap(lastTickAt: number | null, now: number, startedAt: number): Gap | null {
  if (lastTickAt === null || now - lastTickAt <= GAP_MS) return null;
  return { from: lastTickAt, to: now, why: startedAt > lastTickAt ? 'down' : 'asleep' };
}

// ------------------------------------------------------------------ the marker

/** 14:02, as a wake-up's prompt says every time. */
export const clock = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * The line a wake-up's prompt begins with, so the prompt hook, the chat and a reader know it for
 * the session's own: `[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:00]`.
 */
export function wakeMarker(
  entry: { id: string; createdAt: number; dueAt: number; limitAt?: number },
  as: WakeAs = 'same',
): string {
  if (entry.limitAt !== undefined) {
    // Vitrine's own: the session asked for nothing, and the owner said nothing.
    return `[Vitrine wake-up ${entry.id} · made by Vitrine, a plan limit stopped this session at ${clock(entry.limitAt)} · due ${clock(entry.dueAt)}]`;
  }
  const who =
    as === 'fresh'
      ? 'asked by the session this one continues'
      : as === 'branch'
        ? 'asked by the session this one was branched from'
        : 'asked by this session';
  return `[Vitrine wake-up ${entry.id} · ${who} at ${clock(entry.createdAt)} · due ${clock(entry.dueAt)}]`;
}

/** The wake-up id a prompt's marker names, when the prompt begins with one. */
export function markerId(prompt: string): string | null {
  const found = /^\s*\[Vitrine wake-up (w-[0-9a-f]{8}) · /.exec(prompt);
  return found?.[1] ?? null;
}
