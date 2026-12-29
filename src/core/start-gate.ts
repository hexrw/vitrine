// The one gate in front of whatever Vitrine starts with nobody asking for it just then
// (docs/scheduling.md, "Held while the machine is under load"): a routine's run, a wake-up, a
// session carried on after the Mac slept, the master's check-in, a session a session or the master
// starts, and the heavy slot given to a session that does not hold it. Each asks
// `mayStartByItself(kind)` right before it starts: null, go ahead; else why it is held, and it is
// tried again later. What the owner starts by hand never asks.
//
// A reason to hold is one function in REASONS; the first that answers is told. It is asked in the
// server, in a command and in a hook, on every tick, so it reads a small file at most.
import { loadWords, underLoad } from '../shared/load-words.ts';
import type { MachineLoad } from '../shared/types.ts';
import { lastLoad } from './load-file.ts';

/** What is about to start. */
export type StartKind =
  | 'routine'
  | 'wake'
  | 'carry-on'
  | 'check-in'
  | 'review'
  | 'session'
  | 'slot';

export interface StartHold {
  /** The reason's word: a ScheduleWhy, kept on an entry that waits. */
  why: 'load';
  /** The reason in words, to stand after "Held: " or "because ". */
  words: string;
  /** Since when it holds: one spell, told once. */
  since: number;
  /** When it ends, where that is known. */
  until: number | null;
}

type Reason = (kind: StartKind, now: number) => StartHold | null;

/** Held by a load read just now; exported for the words of a reading at hand. */
export function loadHold(load: MachineLoad | null): StartHold | null {
  if (!load || load.heldSince === null) return null;
  return { why: 'load', words: underLoad(loadWords(load)), since: load.heldSince, until: null };
}

/** The machine is critical, or was within the last minute (src/core/machine-load.ts). */
const machineLoaded: Reason = (_kind, now) => loadHold(lastLoad(now));

const REASONS: readonly Reason[] = [machineLoaded];

/** Why this may not start by itself now; null when it may. */
export function mayStartByItself(kind: StartKind, now = Date.now()): StartHold | null {
  for (const reason of REASONS) {
    const hold = reason(kind, now);
    if (hold) return hold;
  }
  return null;
}
