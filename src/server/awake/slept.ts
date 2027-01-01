// This Mac slept while sessions were working (docs/remote.md, "While the Mac sleeps"): told to the
// Inbox once per sleep, with a link to Keep this Mac awake. The scheduler sees the sleep as a gap in
// its clock (src/server/scheduler.ts) and hands each tick here. What worked is what worked at the
// last tick before the gap: after it, Claude's files still name what the sleep cut off.
//
// A sleeping Mac wakes for a moment now and then and sleeps on, so one night is several gaps: those
// that follow each other within SETTLED_MS are one sleep, told once the Mac has stayed awake that long.
import type { Db } from '../../core/db.ts';
import { type RaiseResult, raiseQuietly } from '../../core/inbox.ts';
import { AWAKE_OFF } from '../../core/keep-awake.ts';
import { timePrefs } from '../../core/reminders.ts';
import type { Gap } from '../../core/schedule.ts';
import { getSettings } from '../../core/settings.ts';
import { awakeSays } from '../../shared/keep-awake.ts';
import { clockText, momentText, type TimePrefs, whenText } from '../../shared/time-format.ts';
import type { KeepAwakeState } from '../../shared/types.ts';
import { hostedWorking } from './keeper.ts';

/** Awake for this long without another gap: the sleep is over. */
export const SETTLED_MS = 3 * 60_000;
/** A shorter sleep is not worth a word: a lid closed on the way to another room. */
export const SHORTEST_MS = 5 * 60_000;

/** One sleep: from when to when, how many sessions worked then, and what the hold did. */
export interface Slept {
  from: number;
  to: number;
  working: number;
  state: KeepAwakeState;
}

/** The words of the notice. */
export function sleptNotice(s: Slept, prefs: TimePrefs) {
  const sameDay = new Date(s.from).toDateString() === new Date(s.to).toDateString();
  const from = sameDay ? clockText(s.from, prefs) : whenText(s.from, prefs, s.to);
  const to = sameDay ? clockText(s.to, prefs) : whenText(s.to, prefs, s.to);
  const were = s.working === 1 ? '1 session was' : `${s.working} sessions were`;
  const { word, why } = awakeSays(s.state, (at) => momentText(at, s.to, prefs));
  const held =
    word === 'off'
      ? 'Keep this Mac awake is off. Set to While sessions work, it holds the Mac awake while one is working and lets it sleep after.'
      : word === 'awake'
        ? 'Vitrine was keeping it awake, which does not stop a closed lid, Sleep in the Apple menu, a low battery or heat.'
        : `Keep this Mac awake is on and was ${word === 'not holding' ? 'not holding it' : 'unable to hold it'}: ${why}.`;
  return {
    kind: 'mac-slept',
    title: `The Mac slept ${from} to ${to} while ${were} working`,
    body: `Their work stood still until it woke. ${held}`,
    key: `mac-slept:${s.from}`,
    about: { type: 'setting' as const, id: 'keepMacAwake' },
  };
}

export interface MacSleptOptions {
  db: Db;
  /** What Keep this Mac awake does now (src/server/awake/keeper.ts). */
  state?: () => KeepAwakeState;
  /** Hosted sessions working now; default from the store and Claude's live files. */
  working?: () => number;
  notify?: () => void;
}

export class MacSlept {
  readonly #db: Db;
  readonly #state: () => KeepAwakeState;
  readonly #working: () => number;
  readonly #notify: () => void;
  /** As it stood at the last tick without a gap. */
  #before: Pick<Slept, 'working' | 'state'> | null = null;
  #slept: Slept | null = null;

  constructor({ db, state, working, notify }: MacSleptOptions) {
    this.#db = db;
    this.#state = state ?? (() => AWAKE_OFF);
    this.#working = working ?? (() => hostedWorking(db));
    this.#notify = notify ?? (() => {});
  }

  /** A tick of the scheduler's clock, with the gap it saw; what it told, if it did. */
  tick(now: number, gap: Gap | null): RaiseResult | null {
    if (gap) {
      if (gap.why === 'asleep' && this.#before) this.#extend(gap, this.#before);
      return null;
    }
    const told = this.#slept && now - this.#slept.to >= SETTLED_MS ? this.#tell(this.#slept) : null;
    this.#before = { working: this.#working(), state: this.#state() };
    return told;
  }

  #extend(gap: Gap, before: Pick<Slept, 'working' | 'state'>): void {
    const last = this.#slept;
    if (last && last.working > 0) this.#slept = { ...last, to: gap.to };
    else this.#slept = { from: gap.from, to: gap.to, ...before };
  }

  #tell(slept: Slept): RaiseResult | null {
    this.#slept = null;
    if (slept.working === 0 || slept.to - slept.from < SHORTEST_MS) return null;
    const notice = sleptNotice(slept, timePrefs(getSettings(this.#db)));
    return raiseQuietly(this.#db, notice, { once: true }, () => this.#notify());
  }
}
