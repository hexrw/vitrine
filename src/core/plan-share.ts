// The plan's share kept for the person (docs/scheduling.md, "The plan's share kept for you"): may
// work that starts by itself start now, by the plan's limits? One pure function, heldByPlan, asked
// at each place such work passes through (src/server/plan-gate.ts hands it the readings):
//
//   routine   a routine's run through Claude, at its time   src/server/routine-runner.ts
//   wake      a wake-up, a held start among them            src/server/scheduler.ts
//   carry-on  going on after the Mac slept                  src/server/after-sleep.ts
//   check-in  the master's check-in                         src/server/master/service.ts
//   session   a session another one starts                  src/cli/session.ts
//   master    a session the master starts at once           src/server/master/tools.ts
//
// What the person starts by hand never asks. A command routine asks nothing of the plan (script).

import { UNKNOWN_ACCOUNT, usedNow } from '../shared/plan-accounts.ts';
import { forecastOf } from '../shared/plan-forecast.ts';
import type { AppSettings, PlanHeld, PlanLimitWindow } from '../shared/types.ts';

/** What starts by itself. */
export type Unattended =
  | 'routine'
  | 'script'
  | 'wake'
  | 'carry-on'
  | 'check-in'
  | 'session'
  | 'master';

/** The default of planKeepFrom. */
export const KEEP_FROM = 85;
/** A figure with no reset time counts only while it is this fresh. */
const FRESH_MS = 15 * 60_000;
const WEEK_MS = 7 * 86_400_000;

export interface PlanShareRules {
  /** Held past this share of the 5-hour window; 0: never. */
  keepFrom: number;
  /** Held while the week is more than this many points ahead of an even pace; 0: never. */
  weekAhead: number;
}

export function planShareRules(s: Partial<AppSettings>): PlanShareRules {
  // With the limits not read, what was read before says nothing of now.
  if (s.planLimits === false) return { keepFrom: 0, weekAhead: 0 };
  return { keepFrom: s.planKeepFrom ?? KEEP_FROM, weekAhead: s.planKeepWeekAhead ?? 0 };
}

/** An account's last reading, as the rule needs it. */
export interface ShareAccount {
  key: string;
  active: boolean;
  readAt: number;
  windows: readonly PlanLimitWindow[];
}

/**
 * What holds an account back now, the one that holds longest; null when it has room. A share used
 * only grows until its reset, so a reading of any age stands while its reset is still to come: use
 * since then can only have made it more.
 */
function accountHeld(a: ShareAccount, rules: PlanShareRules, now: number): PlanHeld | null {
  const held: PlanHeld[] = [];
  for (const w of a.windows) {
    const readAt = w.readAt ?? a.readAt;
    if (w.resetsAt === null && now - readAt > FRESH_MS) continue;
    const used = w.severity === 'critical' ? 100 : Math.min(100, w.usedPercent);
    if (usedNow({ ...w, usedPercent: used }, now) === 0) continue;
    const base = { why: 'plan-share' as const, left: 100 - used, ahead: null };
    if (w.kind === 'five-hour' && rules.keepFrom > 0 && used > rules.keepFrom) {
      held.push({ ...base, about: 'five-hour', until: w.resetsAt });
    }
    if (w.kind !== 'weekly') continue;
    if (used >= 100) held.push({ ...base, about: 'week-spent', until: w.resetsAt });
    else if (rules.weekAhead > 0 && w.resetsAt !== null) {
      // Against the time gone by now, not as of the reading: an even pace catches up meanwhile.
      const pace = forecastOf(w, now, undefined, now);
      if (pace && pace.ahead > rules.weekAhead) {
        const until = w.resetsAt - WEEK_MS + ((used - rules.weekAhead) / 100) * WEEK_MS;
        held.push({ ...base, about: 'week-ahead', until: Math.ceil(until), ahead: pace.ahead });
      }
    }
  }
  const last = (h: PlanHeld) => h.until ?? Number.POSITIVE_INFINITY;
  return held.sort((x, y) => last(y) - last(x))[0] ?? null;
}

/**
 * Why work of this kind may not start by itself now, or null when it may. Held only while every
 * account that could take it is; it starts when the first of them has room again. No reading holds
 * nothing: a read that failed must not stop all work.
 */
export function heldByPlan(
  kind: Unattended,
  d: { accounts: readonly ShareAccount[]; rules: PlanShareRules; now: number },
): PlanHeld | null {
  if (kind === 'script' || (d.rules.keepFrom <= 0 && d.rules.weekAhead <= 0)) return null;
  // A reading whose login was not named may be one of the others': alone, or in use, it counts.
  const named = d.accounts.some((a) => a.key !== UNKNOWN_ACCOUNT);
  const accounts = d.accounts.filter((a) => a.key !== UNKNOWN_ACCOUNT || a.active || !named);
  if (accounts.length === 0) return null;
  const held: PlanHeld[] = [];
  for (const a of accounts) {
    const why = accountHeld(a, d.rules, d.now);
    if (!why) return null;
    held.push(why);
  }
  const first = (h: PlanHeld) => h.until ?? Number.POSITIVE_INFINITY;
  return held.sort((x, y) => first(x) - first(y))[0] ?? null;
}

/**
 * Why, in words: "12% of the 5-hour window is left, kept for you". `whose`: "you" on a page or in a
 * notice, "the owner" to a session.
 */
export function heldWhy(h: PlanHeld, whose: 'you' | 'the owner' = 'you'): string {
  switch (h.about) {
    case 'five-hour':
      return h.left < 1
        ? 'the 5-hour window is used up'
        : `${Math.round(h.left)}% of the 5-hour window is left, kept for ${whose}`;
    case 'week-spent':
      return 'the weekly limit is used up';
    case 'week-ahead':
      return `the week is ${Math.round(h.ahead ?? 0)} points ahead of an even pace`;
  }
}

/** "Held until 15:00: 12% of the 5-hour window is left, kept for you". */
export const heldLine = (
  h: PlanHeld,
  time: (at: number) => string,
  whose: 'you' | 'the owner' = 'you',
): string =>
  `Held ${h.until === null ? 'until the plan has room' : `until ${time(h.until)}`}: ${heldWhy(h, whose)}`;
