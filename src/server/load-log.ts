// What keeps the server busy, in its log and counted for `vitrine doctor` (GET /api/gate, `load`):
// a request answered in over SLOW_REQUEST_MS, the event loop running over LAG_MS late, a run of a
// periodic task (src/core/timed.ts) over SLOW_TASK_MS. Each is counted; its lines are capped so a
// stall that lasts does not flood the log: a request's path at most once per 10 s, the loop's lag
// once per 10 s, a task once per minute, the ones held back named on the next line.
//
// Many short runs cost more than a few long ones and leave no such line, so every request and task
// also adds to a total, in memory only: how long and how many times, by the route's pattern
// (src/server/route-names.ts) or the task's name. `vitrine doctor` prints the ten largest since the
// start; every BUSY_EVERY_MS those of the time since the last look are one line in the log, when
// they come to over BUSY_FLOOR_MS together. A request's time is until its answer, what it waited
// for included; a task inside another (the sessions mirror, in the sessions sweep) counts in both.
// The parts of the answers asked for most (`part`, src/core/timed.ts) add up apart from them, as
// their time is their route's already: the doctor prints the ten largest under the routes.
import type { GateResponse, ServerBusy, ServerLoad } from '../shared/types.ts';
import { clip } from './gate.ts';
import { RouteNames } from './route-names.ts';

export const SLOW_REQUEST_MS = 1000;
export const LAG_MS = 500;
export const SLOW_TASK_MS = 250;
/** How often the busiest routes and tasks are a line in the log, and the least they come to: 1% of the time. */
export const BUSY_EVERY_MS = 10 * 60_000;
export const BUSY_FLOOR_MS = 6000;
const BUSIEST = 10;
const LAG_TICK_MS = 1000;
const REQUEST_LINE_MS = 10_000;
const LAG_LINE_MS = 10_000;
const TASK_LINE_MS = 60_000;
const MINUTE = 60_000;
const HOUR_MINUTES = 60;
/** Caps kept at most (one per path, task and the loop); past this the oldest go. */
const MAX_CAPS = 500;

type Kind = 'request' | 'lag' | 'task';

interface Cap {
  /** When its last line was written. */
  from: number;
  /** Lines held back since. */
  held: number;
}

/** A route's or a task's total since the start, and how much of it the last look for the log saw. */
interface Total extends ServerBusy {
  seenMs: number;
  seenRuns: number;
}

const most = (entries: ServerBusy[]): ServerBusy[] =>
  entries.sort((a, b) => b.ms - a.ms).slice(0, BUSIEST);
const largest = (totals: ReadonlyMap<string, Total>): ServerBusy[] =>
  most([...totals.values()].map(({ name, ms, runs }) => ({ name, ms, runs })));

export class LoadLog {
  readonly since: number;
  readonly #write: (line: string) => void;
  readonly #now: () => number;
  /** What durations are read from: finer than `#now`, as most runs take under a millisecond. */
  readonly #clock: () => number;
  /** By route and by task: a route's name starts with its method, a task's never does. */
  readonly #totals = new Map<string, Total>();
  /** By part of a route's answer: inside that route's total, so never added to the others. */
  readonly #parts = new Map<string, Total>();
  #names = new RouteNames([]);
  /** When the busiest were last looked at for the log. */
  #busyFrom: number;
  /** Per kind, how many in each minute of the last hour (by minute since 1970). */
  readonly #minutes = new Map<Kind, Map<number, number>>();
  readonly #caps = new Map<string, Cap>();

  constructor({
    write = (line: string) => console.warn(line),
    now,
  }: { write?: (line: string) => void; now?: () => number } = {}) {
    this.#write = write;
    this.#now = now ?? Date.now;
    this.#clock = now ?? (() => performance.now());
    this.since = this.#now();
    this.#busyFrom = this.since;
  }

  /** The server's routes, as registered: a request counts under the one it reaches. */
  nameRoutes(routes: Iterable<{ path: string }>): void {
    this.#names = new RouteNames(routes);
  }

  /** Times a request until its answer (not its body's streaming); the answer goes through as is. */
  request<T>(method: string, path: string, answer: () => T): T {
    const start = this.#clock();
    const out = answer();
    const done = () => this.requestDone(method, path, this.#clock() - start);
    // The same answer goes back, its type untouched; a failed one is timed too, and still fails.
    if (out instanceof Promise) void out.then(done, done);
    else done();
    return out;
  }

  /** A request was answered in `ms`; `path` has no query. */
  requestDone(method: string, path: string, ms: number): void {
    this.#add(this.#names.nameOf(method, path), ms);
    if (ms <= SLOW_REQUEST_MS) return;
    const what = `${clip(method, 16)} ${clip(path, 120)}`;
    this.#record('request', `request ${what}`, REQUEST_LINE_MS, `slow request ${what}`, ms);
  }

  /** A run of a periodic task took `ms`. */
  task(name: string, ms: number): void {
    this.#add(name, ms);
    if (ms <= SLOW_TASK_MS) return;
    const what = clip(name, 80);
    this.#record('task', `task ${what}`, TASK_LINE_MS, `slow task ${what}`, ms);
  }

  /** A part of a route's answer took `ms`. */
  part(name: string, ms: number): void {
    this.#add(name, ms, this.#parts);
  }

  /** The loop's timer fired `ms` late. */
  lag(ms: number): void {
    if (ms <= LAG_MS) return;
    this.#record('lag', 'lag', LAG_LINE_MS, 'loop lag', ms);
  }

  /** The busiest since the last look as one line, when they come to more than the floor. */
  tellBusiest(): void {
    const now = this.#now();
    const minutes = Math.max(1, Math.round((now - this.#busyFrom) / MINUTE));
    this.#busyFrom = now;
    let all = 0;
    const ran: ServerBusy[] = [];
    for (const total of this.#totals.values()) {
      const ms = total.ms - total.seenMs;
      const runs = total.runs - total.seenRuns;
      total.seenMs = total.ms;
      total.seenRuns = total.runs;
      if (runs === 0) continue;
      all += ms;
      ran.push({ name: total.name, ms, runs });
    }
    if (all <= BUSY_FLOOR_MS) return;
    const said = most(ran).map((b) => `${b.name} ${Math.round(b.ms)} ms (${b.runs})`);
    this.#write(
      `vitrine: busiest in ${minutes} min, ${Math.round(all)} ms in all: ${said.join(', ')}`,
    );
  }

  /**
   * A timer every second that says how late it fired, and has the busiest told when that is due;
   * returns what stops it.
   */
  watchLoop(): () => void {
    let due = this.#now() + LAG_TICK_MS;
    const timer = setInterval(() => {
      const now = this.#now();
      this.lag(now - due);
      due = now + LAG_TICK_MS;
      if (now - this.#busyFrom >= BUSY_EVERY_MS) this.tellBusiest();
    }, LAG_TICK_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  /** How many of each in the last hour, and the busiest since the start. */
  summary(): ServerLoad {
    const minute = Math.floor(this.#now() / MINUTE);
    return {
      slowRequests: this.#count('request', minute),
      loopLags: this.#count('lag', minute),
      slowTasks: this.#count('task', minute),
      since: this.since,
      busiest: largest(this.#totals),
      parts: largest(this.#parts),
    };
  }

  #add(name: string, ms: number, totals = this.#totals): void {
    const total = totals.get(name);
    if (total) {
      total.ms += ms;
      total.runs++;
    } else totals.set(name, { name, ms, runs: 1, seenMs: 0, seenRuns: 0 });
  }

  #count(kind: Kind, minute: number): number {
    const counts = this.#minutes.get(kind);
    if (!counts) return 0;
    let total = 0;
    for (const [at, n] of counts) {
      if (at <= minute - HOUR_MINUTES) counts.delete(at);
      else total += n;
    }
    return total;
  }

  #record(kind: Kind, key: string, every: number, what: string, ms: number): void {
    const at = this.#now();
    const minute = Math.floor(at / MINUTE);
    const counts = this.#minutes.get(kind) ?? new Map<number, number>();
    this.#minutes.set(kind, counts);
    counts.set(minute, (counts.get(minute) ?? 0) + 1);
    if (counts.size > HOUR_MINUTES) this.#count(kind, minute);
    const cap = this.#caps.get(key);
    if (cap && at - cap.from < every) {
      cap.held++;
      return;
    }
    const held = cap && cap.held > 0 ? ` (${cap.held} more like it not logged)` : '';
    this.#caps.delete(key);
    this.#caps.set(key, { from: at, held: 0 });
    if (this.#caps.size > MAX_CAPS) {
      const oldest = this.#caps.keys().next().value;
      if (oldest !== undefined) this.#caps.delete(oldest);
    }
    this.#write(`vitrine: ${what} ${Math.round(ms)} ms${held}`);
  }
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `vitrine doctor`'s line: what kept the server busy in the last hour, from GET /api/gate. */
export function loadSummary(answer: GateResponse): string {
  const load = answer.load;
  if (!load) return 'the server does not count them (an older build)';
  const span =
    answer.now - load.since < HOUR_MINUTES * MINUTE
      ? 'since the server started'
      : 'in the last hour';
  return (
    `${counted(load.slowRequests, 'slow request', 'slow requests')} (over ${SLOW_REQUEST_MS} ms), ` +
    `${counted(load.loopLags, 'loop lag', 'loop lags')} (over ${LAG_MS} ms), ` +
    `${counted(load.slowTasks, 'slow task', 'slow tasks')} (over ${SLOW_TASK_MS} ms) ${span}` +
    "; each in the server's log"
  );
}

/** `vitrine doctor`'s table: what took the server the most time since it started, a line each. */
export function busiestLines(answer: GateResponse): string[] {
  return tableOf(answer.load?.busiest ?? []);
}

/** The table under it: which parts of the answers asked for most that time went to. */
export function partsLines(answer: GateResponse): string[] {
  return tableOf(answer.load?.parts ?? []);
}

function tableOf(busiest: readonly ServerBusy[]): string[] {
  if (busiest.length === 0) return [];
  const time = (ms: number) =>
    ms < 10_000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`;
  const wide = Math.max(...busiest.map((b) => b.name.length));
  return busiest.map(
    (b) =>
      `${b.name.padEnd(wide)}  ${time(b.ms).padStart(7)} in ${counted(b.runs, 'run', 'runs')}, ` +
      `${(b.ms / b.runs).toFixed(1)} ms each`,
  );
}
