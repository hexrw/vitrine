// How a Claude subscription stands, in one word (docs/usage.md, "The state"): plain functions of its
// last reading and the clock, shared by the server, the command and the page, their words included.
// Nothing here reads the store, a file or the clock.
//
//   spent    a window that counts is used up, or Claude Code refused on it, until it resets
//   nearly   one is at planLimitsWarnAt or past it, or Claude Code warned on it
//   old      the reading says nothing of now: an hour for the 5-hour window, a day for a week
//   ahead    the 5-hour window runs out before its reset at this rate, or the week does or is
//            AHEAD_FROM points ahead of an even pace (what a session is told of, src/hooks/limits.ts)
//   reset    a window's reset has passed since it was read: it begins again at nothing
//   fine     none of these
//   never    no reading at all
//
// The worst of the windows wins, in that order, and the state carries the window. A share used only
// grows until its reset, so spent and nearly hold however old the reading is. The 5-hour window and
// the week count whole; a model's own week only once it is near or spent, and then as nearly: the
// other models go on.
import { hasReset, UNKNOWN_ACCOUNT, usedNow } from './plan-accounts.ts';
import { AHEAD_FROM, paceWords } from './plan-forecast.ts';
import type {
  LimitState,
  LimitStateName,
  LimitsOverview,
  PlanLimitKind,
  PlanLimitsAccount,
  PlanLimitWindow,
} from './types.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A reading of a window says how it is now for this long: as long as the forecast draws a rate. */
const FRESH: Record<PlanLimitKind, number> = {
  'five-hour': HOUR,
  weekly: DAY,
  'weekly-model': DAY,
  other: HOUR,
};

/** Which account Claude Code is logged in as is known for this long after a read named it. */
export const ACTIVE_FRESH_MS = HOUR;

/** The worst first. */
const RANK: readonly LimitStateName[] = [
  'never',
  'spent',
  'nearly',
  'old',
  'ahead',
  'reset',
  'fine',
];

export type Level = 'near' | 'reached';

/** How near its limit a window is; null when not near. warnAt 0: only Claude Code's warning. */
export function levelOf(
  w: Pick<PlanLimitWindow, 'usedPercent' | 'severity'>,
  warnAt: number,
): Level | null {
  if (w.severity === 'critical' || w.usedPercent >= 100) return 'reached';
  if (w.severity === 'warning' || (warnAt > 0 && w.usedPercent >= warnAt)) return 'near';
  return null;
}

/** The window in a sentence: "the 5-hour window", "the weekly limit for Fable". */
export function windowPhrase(w: Pick<PlanLimitWindow, 'kind' | 'label'>): string {
  switch (w.kind) {
    case 'five-hour':
      return 'the 5-hour window';
    case 'weekly':
      return 'the weekly limit';
    case 'weekly-model':
      return `the weekly limit for ${w.label}`;
    default:
      return `the limit “${w.label}”`;
  }
}

/** Whether a window holds up everything once it is spent: a model's own week holds up that model. */
const countsWhole = (w: PlanLimitWindow) => w.kind === 'five-hour' || w.kind === 'weekly';

/** One window's state; null for a model's own week (or an unknown limit) that is not near. */
function windowState(
  w: PlanLimitWindow,
  readAt: number,
  warnAt: number,
  now: number,
): LimitStateName | null {
  const whole = countsWhole(w);
  if (hasReset(w, now)) return whole ? 'reset' : null;
  const old = now - (w.readAt ?? readAt) > FRESH[w.kind];
  const level = levelOf(w, warnAt);
  // With no reset known, a figure holds only as long as its reading is fresh.
  if (level && !(old && w.resetsAt === null)) {
    return level === 'reached' && whole ? 'spent' : 'nearly';
  }
  if (!whole) return null;
  if (old) return 'old';
  const f = w.forecast;
  const ahead = f?.says === 'runs-out' || (w.kind === 'weekly' && (f?.ahead ?? 0) >= AHEAD_FROM);
  return ahead ? 'ahead' : 'fine';
}

/**
 * Whether the active account is the one Claude Code is logged in as now, as far as is known: what a
 * read said an hour ago says little, since a switcher changes the login by itself.
 */
export const activeNow = (activeReadAt: number | null | undefined, now: number): boolean =>
  activeReadAt != null && now - activeReadAt <= ACTIVE_FRESH_MS;

/** Of two windows in the same state, the one to name: spent, the last to reset; else the fuller. */
const before = (name: LimitStateName, a: PlanLimitWindow, b: PlanLimitWindow): boolean =>
  name === 'spent'
    ? (a.resetsAt ?? Number.POSITIVE_INFINITY) > (b.resetsAt ?? Number.POSITIVE_INFINITY)
    : a.usedPercent > b.usedPercent;

/** How a subscription stands as of `now`, by its last reading; null is none. */
export function limitStateOf(
  reading: Pick<PlanLimitsAccount, 'readAt' | 'windows'> | null,
  { warnAt, now }: { warnAt: number; now: number },
): LimitState {
  if (!reading) return { name: 'never', window: null, until: null };
  let worst: { name: LimitStateName; window: PlanLimitWindow } | null = null;
  for (const window of reading.windows) {
    const name = windowState(window, reading.readAt, warnAt, now);
    if (!name) continue;
    const by = worst ? RANK.indexOf(name) - RANK.indexOf(worst.name) : -1;
    if (!worst || by < 0 || (by === 0 && before(name, window, worst.window))) {
      worst = { name, window };
    }
  }
  // Nothing that counts whole was read: how old the reading is, is all there is to say.
  if (!worst) {
    const old = now - reading.readAt > HOUR;
    return { name: old ? 'old' : 'fine', window: null, until: null };
  }
  return { ...worst, until: worst.name === 'spent' ? worst.window.resetsAt : null };
}

/** Whether it can be used now; null when the last reading does not say. */
export function usableNow(state: Pick<LimitState, 'name'>): boolean | null {
  if (state.name === 'old' || state.name === 'never') return null;
  return state.name !== 'spent';
}

/** How much of the window that holds it up first is used now: a model's own week holds up that model alone. */
export const fullestNow = (windows: readonly PlanLimitWindow[], now: number): number =>
  Math.max(0, ...windows.filter(countsWhole).map((w) => usedNow(w, now)));

/**
 * All of them in a few figures: how many, how many can be used now and of how many that is not
 * known, the mean of their weekly shares and the next reset that gives anything back.
 */
export function limitsOverviewOf(
  accounts: readonly Pick<PlanLimitsAccount, 'key' | 'readAt' | 'windows'>[],
  unread: number,
  o: { warnAt: number; now: number },
): LimitsOverview {
  const usable = accounts.map((a) => usableNow(limitStateOf(a, o)));
  const named = accounts.filter((a) => a.key !== UNKNOWN_ACCOUNT);
  const weeks = (named.length > 0 ? named : accounts)
    .flatMap((a) => a.windows.find((w) => w.kind === 'weekly') ?? [])
    .map((w) => usedNow(w, o.now));
  const resets = accounts
    .flatMap((a) => a.windows)
    .filter((w) => countsWhole(w) && w.usedPercent > 0 && !hasReset(w, o.now))
    .flatMap((w) => w.resetsAt ?? []);
  return {
    subscriptions: accounts.length + unread,
    usable: usable.filter((u) => u === true).length,
    unknown: usable.filter((u) => u === null).length + unread,
    week: weeks.length > 0 ? weeks.reduce((sum, w) => sum + w, 0) / weeks.length : null,
    weeks: weeks.length,
    nextReset: resets.length > 0 ? Math.min(...resets) : null,
  };
}

// ------------------------------------------------------------------ the words

const WORD: Record<LimitStateName, string> = {
  fine: 'Fine',
  ahead: 'Ahead of pace',
  nearly: 'Nearly spent',
  spent: 'Spent',
  reset: 'Reset',
  old: 'Old reading',
  never: 'Never read',
};

/** The state's word: "Fine", "Spent until 15:00". `time` writes a moment as the reader's clock does. */
export const stateWord = (s: LimitState, time: (at: number) => string): string =>
  s.name === 'spent' && s.until !== null ? `${WORD.spent} until ${time(s.until)}` : WORD[s.name];

/** What marks the active account: "active now", or that it was when that was last read. */
export const activeWord = (activeReadAt: number | null | undefined, now: number): string =>
  activeNow(activeReadAt, now) ? 'active now' : 'active when last read';

/** What a subscription without a reading needs, in a sentence. */
export const HOW_TO_READ =
  'No reading yet. Log in to Claude Code as it once and read the limits, or let your account switcher read it.';

/**
 * Which window the state is about and what is the matter with it: "the 5-hour window is at 92%";
 * null where the word says it all.
 */
export function stateWhy(s: LimitState): string | null {
  const w = s.window;
  if (!w) return null;
  const name = windowPhrase(w);
  switch (s.name) {
    case 'spent':
      return `${name} is used up`;
    case 'nearly':
      return levelOf(w, 0) === 'reached'
        ? `${name} is used up; the rest goes on`
        : `${name} is at ${Math.round(w.usedPercent)}%`;
    case 'ahead':
      return w.forecast?.says === 'runs-out'
        ? `${name} runs out before it resets, at this rate`
        : `${name} is ${paceWords(w.forecast?.ahead ?? 0)}`;
    case 'reset':
      return `${name} has reset since it was read`;
    case 'old':
      return `${name} was read too long ago to say how it is now`;
    default:
      return null;
  }
}

/** At most this many are named before "2 more". */
const NAMED = 3;

/**
 * Which of several can be used now, the one with the most room first, each with its fullest window,
 * and which comes back first, a line each: "Usable now: st…@shop.example (26% used)",
 * "an…@example.com again from 15:00". None with fewer than two, when all of them can be used, and when
 * nothing is known of any: the overview then says all there is.
 */
export function usableWords(
  all: readonly { name: string; state: LimitState; used: number }[],
  time: (at: number) => string,
): string[] {
  const usable = all.filter((a) => usableNow(a.state) === true).sort((a, b) => a.used - b.used);
  const spent = all.filter((a) => a.state.name === 'spent');
  if (all.length < 2 || usable.length === all.length || usable.length + spent.length === 0) {
    return [];
  }
  const more = usable.length > NAMED ? usable.length - NAMED + 1 : 0;
  const names = usable
    .slice(0, usable.length - more)
    .map((a) => `${a.name}\u00a0(${Math.round(a.used)}%\u00a0used)`);
  const said =
    names.length > 0
      ? `Usable now: ${[...names, ...(more > 0 ? [`${more} more`] : [])].join(', ')}`
      : spent.length === all.length
        ? 'None usable now'
        : 'None known to be usable now';
  let first: { name: string; until: number } | null = null;
  for (const { name, state } of spent) {
    if (state.until !== null && (first === null || state.until < first.until)) {
      first = { name, until: state.until };
    }
  }
  return first ? [said, `${first.name} again from ${time(first.until)}`] : [said];
}

/**
 * "2 subscriptions · 1 usable now · week 43% together · next reset 15:00". `named`: under the lines of
 * `usableWords`, which say by name how many there are to use; their count is not said again.
 */
export function overviewWords(
  o: LimitsOverview,
  time: (at: number) => string,
  named = false,
): string {
  const one = o.subscriptions === 1;
  const known = o.subscriptions - o.unknown;
  return [
    named ? null : `${o.subscriptions} ${one ? 'subscription' : 'subscriptions'}`,
    named || known === 0
      ? null
      : one
        ? o.usable
          ? 'usable now'
          : 'spent'
        : `${o.usable} usable now`,
    o.unknown === 0 ? null : one ? 'not known now' : `${o.unknown} not known now`,
    o.week === null ? null : `week ${Math.round(o.week)}%${o.weeks > 1 ? ' together' : ''}`,
    o.nextReset === null ? null : `next reset ${time(o.nextReset)}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}
