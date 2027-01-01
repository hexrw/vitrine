// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the web server's keeper. Each
// evaluation reads the settings, what works now or is about to and whether remote access is on,
// then the power source when it matters, asks the rule (decideAwake, src/core/keep-awake.ts)
// and holds or lets go (hold.ts). It runs on the scheduler's tick and at once when a setting,
// remote access or a session's state changes (serve.ts); evaluations never overlap. When
// something last worked is kept in memory alone: a restarted server lets go a few minutes sooner.
import type { Db } from '../../core/db.ts';
import { listHosted, liveRecordOf, statusOf } from '../../core/hosted.ts';
import {
  AWAKE_AHEAD_MS,
  AWAKE_OFF,
  countsSessions,
  decideAwake,
  keepAwakeChoice,
  needsPower,
  workWhy,
} from '../../core/keep-awake.ts';
import { goingHosted } from '../../core/long/keep-store.ts';
import { openRoutineRuns } from '../../core/routines.ts';
import { sayHere } from '../../core/say.ts';
import { startDueAt } from '../../core/schedule-store.ts';
import { readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import { AWAKE_LINGER_MS, awakeUntil } from '../../shared/keep-awake.ts';
import type { AppSettings, KeepAwakeState, PowerSource } from '../../shared/types.ts';
import { type AwakeHold, ChildHold } from './hold.ts';
import { PowerReader } from './power.ts';

/** Hosted sessions running now whose Claude is busy by its live file. */
export function hostedWorking(db: Db, live = readLive()): number {
  return listHosted(db).filter(
    (row) =>
      row.archivedAt === null &&
      row.state === 'running' &&
      statusOf(liveRecordOf(row, live)) === 'busy',
  ).length;
}

/** Long-living sessions that are about to go on by themselves. */
export function longWaiting(db: Db): number {
  const going = goingHosted(db);
  if (going.size === 0) return 0;
  return listHosted(db).filter((row) => row.archivedAt === null && going.has(row.id)).length;
}

/** What starts or runs besides the working sessions: routines' runs, and what is due in minutes. */
export interface AwakeComing {
  routines: number;
  dueAt: number | null;
  longWaiting: number;
}

const NOTHING: AwakeComing = { routines: 0, dueAt: null, longWaiting: 0 };

/** From the store. A run that waits for the owner does not count: nothing of it goes on. */
export function comingFrom(db: Db, settings: AppSettings, now: number): AwakeComing {
  return {
    routines: openRoutineRuns(db).filter((r) => r.outcome === 'running').length,
    dueAt: startDueAt(db, now, AWAKE_AHEAD_MS),
    longWaiting: settings.keepAwakeLong === true ? longWaiting(db) : 0,
  };
}

export interface MacAwakeOptions {
  db: Db;
  /** Remote access is on (the gate's switch). */
  remoteOn: () => boolean;
  /** The hold; default the platform's child (tests hand one over a fake runner). */
  hold?: AwakeHold;
  /** The power source; default PowerReader (pmset at most once a minute on macOS). */
  power?: () => Promise<PowerSource>;
  /** The battery's share of charge in %; default from the same read. */
  battery?: () => Promise<number | null>;
  /** Hosted sessions working now; default from the store and Claude's live files. */
  working?: () => number;
  now?: () => number;
  /** What it does changed: the pages hear. */
  notify?: () => void;
}

export class MacAwake {
  readonly #db: Db;
  readonly #remoteOn: () => boolean;
  readonly #hold: AwakeHold;
  readonly #power: () => Promise<PowerSource>;
  readonly #battery: () => Promise<number | null>;
  readonly #working: () => number;
  readonly #now: () => number;
  readonly #notify: () => void;
  #state: KeepAwakeState = { ...AWAKE_OFF };
  /** The settings last seen: a change forgets the hold's failures. */
  #seen: string | null = null;
  /** When something last worked, for the minutes it holds on after. */
  #workedAt: number | null = null;
  #running: Promise<void> | null = null;
  #again = false;
  #stopped = false;

  constructor({
    db,
    remoteOn,
    hold,
    power,
    battery,
    working,
    now = Date.now,
    notify,
  }: MacAwakeOptions) {
    this.#db = db;
    this.#remoteOn = remoteOn;
    // A child that stopped by itself is noticed at once: evaluated again (it waits its minute).
    this.#hold = hold ?? new ChildHold({ changed: () => void this.evaluate() });
    const reader = power ? null : new PowerReader();
    this.#power = power ?? (() => (reader as PowerReader).read());
    this.#battery = battery ?? (() => reader?.percent() ?? Promise.resolve(null));
    this.#now = now;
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
    const now = this.#now();
    const settings = getSettings(this.#db);
    const choice = keepAwakeChoice(settings);
    const onBattery = settings.keepAwakeOnBattery === true;
    const floor = settings.keepAwakeBatteryFloor ?? 0;
    const until = choice === 'off' ? null : awakeUntil(settings.keepAwakeUntil);
    const seen = `${choice} ${onBattery} ${floor} ${until} ${settings.keepAwakeLong}`;
    if (this.#seen !== null && this.#seen !== seen) this.#hold.reset();
    this.#seen = seen;
    const counts = countsSessions(choice);
    const working = counts ? this.#working() : 0;
    const coming = counts ? comingFrom(this.#db, settings, now) : NOTHING;
    if (counts && workWhy({ working, ...coming })) this.#workedAt = now;
    const facts = {
      choice,
      working,
      ...coming,
      workedAt: this.#workedAt,
      remote: this.#remoteOn(),
      until,
      floor,
      now,
    };
    // The power source only when it decides: something to hold for, and a condition on the power.
    const wanted = decideAwake({ ...facts, onBattery: true, power: 'mains' });
    const asks = wanted.hold && needsPower(choice, onBattery, floor);
    const power: PowerSource = asks ? await this.#power() : 'unknown';
    const battery = asks && onBattery && power !== 'mains' ? await this.#battery() : null;
    if (this.#stopped) return;
    const decision = decideAwake({ ...facts, onBattery, power, battery });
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
      remote: facts.remote,
      power,
      problem,
      pid: held.pid,
      since: held.since,
      ...coming,
      restsUntil:
        decision.why === 'resting' && this.#workedAt !== null
          ? this.#workedAt + AWAKE_LINGER_MS
          : null,
      until,
      battery,
      floor,
    });
  }

  #set(next: KeepAwakeState): void {
    const before = this.#state;
    this.#state = next;
    const said = (s: KeepAwakeState) =>
      JSON.stringify([
        [s.choice, s.onBattery, s.holding, s.why, s.working, s.remote, s.problem],
        [s.dueAt, s.longWaiting, s.restsUntil, s.until, s.floor],
        // The charge only while it is the reason: else every percent would be news.
        s.why === 'low-battery' ? s.battery : null,
      ]);
    if (said(before) !== said(next)) this.#notify();
  }

  /** The server stops: the child is stopped and nothing is held again. */
  stop(): void {
    this.#stopped = true;
    this.#hold.release();
    this.#state = { ...this.#state, holding: false, pid: null, since: null };
  }
}
