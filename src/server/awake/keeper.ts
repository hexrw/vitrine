// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the web server's keeper. Each
// evaluation reads the two settings, whether a hosted session works and whether remote access is
// on, then the power source when it matters, asks the rule (decideAwake, src/core/keep-awake.ts)
// and holds or lets go (hold.ts). It runs on the scheduler's tick and at once when a setting,
// remote access or a session's state changes (serve.ts); evaluations never overlap.
import type { Db } from '../../core/db.ts';
import { listHosted, liveRecordOf, statusOf } from '../../core/hosted.ts';
import { AWAKE_OFF, decideAwake, keepAwakeChoice } from '../../core/keep-awake.ts';
import { goingHosted } from '../../core/long/keep-store.ts';
import { sayHere } from '../../core/say.ts';
import { readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import type { KeepAwakeState, PowerSource } from '../../shared/types.ts';
import { type AwakeHold, ChildHold } from './hold.ts';
import { PowerReader } from './power.ts';

/**
 * Hosted sessions running now whose Claude is busy by its live file, and the long-living ones that
 * are about to go on by themselves: the minutes before that must not put the computer to sleep.
 */
export function hostedWorking(db: Db, live = readLive()): number {
  const goesOn = goingHosted(db);
  return listHosted(db).filter(
    (row) =>
      row.archivedAt === null &&
      (goesOn.has(row.id) ||
        (row.state === 'running' && statusOf(liveRecordOf(row, live)) === 'busy')),
  ).length;
}

export interface MacAwakeOptions {
  db: Db;
  /** Remote access is on (the gate's switch). */
  remoteOn: () => boolean;
  /** The hold; default the platform's child (tests hand one over a fake runner). */
  hold?: AwakeHold;
  /** The power source; default PowerReader (pmset at most once a minute on macOS). */
  power?: () => Promise<PowerSource>;
  /** Hosted sessions working now; default from the store and Claude's live files. */
  working?: () => number;
  /** What it does changed: the pages hear. */
  notify?: () => void;
}

export class MacAwake {
  readonly #db: Db;
  readonly #remoteOn: () => boolean;
  readonly #hold: AwakeHold;
  readonly #power: () => Promise<PowerSource>;
  readonly #working: () => number;
  readonly #notify: () => void;
  #state: KeepAwakeState = { ...AWAKE_OFF };
  /** The settings last seen: a change forgets the hold's failures. */
  #seen: string | null = null;
  #running: Promise<void> | null = null;
  #again = false;
  #stopped = false;

  constructor({ db, remoteOn, hold, power, working, notify }: MacAwakeOptions) {
    this.#db = db;
    this.#remoteOn = remoteOn;
    // A child that stopped by itself is noticed at once: evaluated again (it waits its minute).
    this.#hold = hold ?? new ChildHold({ changed: () => void this.evaluate() });
    const reader = power ? null : new PowerReader();
    this.#power = power ?? (() => (reader as PowerReader).read());
    this.#working = working ?? (() => hostedWorking(db));
    this.#notify = notify ?? (() => {});
  }

  state(): KeepAwakeState {
    return this.#state;
  }

  /** Evaluates now; one at a time, and one more after when asked again meanwhile. */
  evaluate(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = (async () => {
      try {
        do {
          this.#again = false;
          await this.#once();
        } while (this.#again && !this.#stopped);
      } catch (error) {
        console.error(sayHere('vitrine: keep this Mac awake:'), error);
      } finally {
        this.#running = null;
      }
    })();
    return this.#running;
  }

  async #once(): Promise<void> {
    if (this.#stopped) return;
    const settings = getSettings(this.#db);
    const choice = keepAwakeChoice(settings);
    const onBattery = settings.keepAwakeOnBattery === true;
    const seen = `${choice} ${onBattery}`;
    if (this.#seen !== null && this.#seen !== seen) this.#hold.reset();
    this.#seen = seen;
    const working = choice === 'sessions' || choice === 'both' ? this.#working() : 0;
    const remote = this.#remoteOn();
    // The power source only when it decides: something to hold for, and the battery switch off.
    const wanted = decideAwake({ choice, onBattery: true, power: 'mains', working, remote });
    const power: PowerSource = wanted.hold && !onBattery ? await this.#power() : 'unknown';
    if (this.#stopped) return;
    const decision = decideAwake({ choice, onBattery, power, working, remote });
    if (decision.hold) this.#hold.hold();
    else this.#hold.release();
    const held = this.#hold.state();
    let why: KeepAwakeState['why'] = decision.why;
    let problem: string | null = null;
    if (decision.hold && !held.holding) {
      why = held.unsupported ? 'unsupported' : 'failed';
      problem = held.problem ?? 'not started yet';
    }
    this.#set({
      choice,
      onBattery,
      holding: held.holding,
      why,
      working,
      remote,
      power,
      problem,
      pid: held.pid,
      since: held.since,
    });
  }

  #set(next: KeepAwakeState): void {
    const before = this.#state;
    this.#state = next;
    const said = (s: KeepAwakeState) =>
      JSON.stringify([s.choice, s.onBattery, s.holding, s.why, s.working, s.remote, s.problem]);
    if (said(before) !== said(next)) this.#notify();
  }

  /** The server stops: the child is stopped and nothing is held again. */
  stop(): void {
    this.#stopped = true;
    this.#hold.release();
    this.#state = { ...this.#state, holding: false, pid: null, since: null };
  }
}
