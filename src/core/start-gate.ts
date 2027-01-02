// The one gate in front of whatever Vitrine starts with nobody asking for it just then
// (docs/scheduling.md, "Held while the machine is under load"): a routine's run, a wake-up, a
// session carried on after the Mac slept, the master's check-in, a session a session or the master
// starts, a long-living session's going on or looking back, a message between the sessions of a team,
// and the heavy slot given to a session that does not hold it. Each asks
// `mayStartByItself(kind)` right before it starts: null, go ahead; else why it is held, and it is
// tried again later. What the owner starts by hand never asks.
//
// A reason to hold is one function in REASONS; the first that answers is told: the team of the session
// it is for is paused (teams.ts, handed in by who asks), this machine under load, then the plan's
// share kept for the owner (plan-share.ts). It is asked in the server, in a
// command and in a hook, on every tick, so it reads a small file at most; the plan's readings are
// handed in by who asks (src/server/plan-gate.ts), and the compiler wants them wherever work that
// uses the plan starts.
import { loadWords, underLoad } from '../shared/load-words.ts';
import type { MachineLoad, PlanHeld } from '../shared/types.ts';
import { lastLoad } from './load-file.ts';
import { heldWhy } from './plan-share.ts';

/**
 * What starts by itself and asks nothing of the plan: a routine's command, a review, the slot, and
 * what the owner wrote to a whole team, since the plan's share is kept for them.
 */
export type PlanFree = 'script' | 'review' | 'slot' | 'team-owner';

/** What is about to start. */
export type StartKind =
  | PlanFree
  | 'routine'
  | 'wake'
  | 'carry-on'
  | 'check-in'
  | 'nudge'
  | 'look-back'
  | 'team'
  | 'session';

/** Held by this machine's load. */
export interface LoadHold {
  /** The reason's word: a ScheduleWhy, kept on an entry that waits. */
  why: 'load';
  /** The reason in words, to stand after "Held: " or "because ". */
  words: string;
  /** Since when it holds: one spell, told once (start-held.ts). */
  since: number;
  /** When it ends, where that is known. */
  until: number | null;
}

/** Held by the plan's share kept for the owner; told once per piece of work, by who holds it. */
export interface PlanHold {
  why: 'plan-share';
  words: string;
  until: number | null;
  /** What the rule found, for its words to a session and the time it starts. */
  plan: PlanHeld;
}

/** The session is in a team that is paused; the team's page says so, nobody is told. */
export interface TeamHold {
  why: 'team-paused';
  words: string;
  until: null;
}

export type StartHold = LoadHold | PlanHold | TeamHold;

/** The paused team of the session it is for (teamHolds in teams.ts); absent or null: none. */
export type PausedTeam = { name: string } | null | undefined;

/** What the plan's limits say of such work at `now`; who asks has the readings. */
export type PlanAsk = (kind: StartKind, now: number) => PlanHeld | null;

type Reason = (kind: StartKind, now: number, plan: PlanAsk, team: PausedTeam) => StartHold | null;

const teamPaused: Reason = (_kind, _now, _plan, team) =>
  team ? { why: 'team-paused', words: `its team “${team.name}” is paused`, until: null } : null;

/** Held by a load read just now; exported for the words of a reading at hand. */
export function loadHold(load: MachineLoad | null): LoadHold | null {
  if (!load || load.heldSince === null) return null;
  return { why: 'load', words: underLoad(loadWords(load)), since: load.heldSince, until: null };
}

/**
 * The machine is critical, or was within the last minute (src/core/machine-load.ts). Its file is
 * stamped by this machine's own clock, so the caller's `now`, which tests move, is not asked.
 */
const machineLoaded: Reason = () => loadHold(lastLoad());

/** The plan is nearly used up, and the rest is the owner's (src/core/plan-share.ts). */
const planKept: Reason = (kind, now, plan) => {
  const held = plan(kind, now);
  return held && { why: held.why, words: heldWhy(held), until: held.until, plan: held };
};

const REASONS: readonly Reason[] = [teamPaused, machineLoaded, planKept];

/** Why this may not start by itself now; null when it may. */
export function mayStartByItself(kind: PlanFree): LoadHold | null;
export function mayStartByItself(
  kind: StartKind,
  now: number,
  plan: PlanAsk,
): LoadHold | PlanHold | null;
export function mayStartByItself(
  kind: StartKind,
  now: number,
  plan: PlanAsk,
  team: PausedTeam,
): StartHold | null;
export function mayStartByItself(
  kind: StartKind,
  now = Date.now(),
  plan: PlanAsk = () => null,
  team: PausedTeam = null,
): StartHold | null {
  for (const reason of REASONS) {
    const hold = reason(kind, now, plan, team);
    if (hold) return hold;
  }
  return null;
}
