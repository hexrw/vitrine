// What keeps the server busy, in its log and counted for `vitrine doctor` (GET /api/gate, `load`):
// a request answered in over SLOW_REQUEST_MS, the event loop running over LAG_MS late, a run of a
// periodic task (src/core/timed.ts) over SLOW_TASK_MS. Each is counted; its lines are capped so a
// stall that lasts does not flood the log: a request's path at most once per 10 s, the loop's lag
// once per 10 s, a task once per minute, the ones held back named on the next line.
import type { GateResponse, ServerLoad } from '../shared/types.ts';
import { clip } from './gate.ts';

export const SLOW_REQUEST_MS = 1000;
export const LAG_MS = 500;
export const SLOW_TASK_MS = 250;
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

export class LoadLog {
  readonly since: number;
  readonly #write: (line: string) => void;
  readonly #now: () => number;
  /** Per kind, how many in each minute of the last hour (by minute since 1970). */
  readonly #minutes = new Map<Kind, Map<number, number>>();
  readonly #caps = new Map<string, Cap>();

  constructor({
    write = (line: string) => console.warn(line),
    now = Date.now,
  }: { write?: (line: string) => void; now?: () => number } = {}) {
    this.#write = write;
    this.#now = now;
    this.since = now();
  }

  /** Times a request until its answer (not its body's streaming); the answer goes through as is. */
  request<T>(method: string, path: string, answer: () => T): T {
    const start = this.#now();
    const out = answer();
    const done = () => this.requestDone(method, path, this.#now() - start);
    // The same answer goes back, its type untouched; a failed one is timed too, and still fails.
    if (out instanceof Promise) void out.then(done, done);
    else done();
    return out;
  }

  /** A request was answered in `ms`; `path` has no query. */
  requestDone(method: string, path: string, ms: number): void {
    if (ms <= SLOW_REQUEST_MS) return;
    const what = `${clip(method, 16)} ${clip(path, 120)}`;
    this.#record('request', `request ${what}`, REQUEST_LINE_MS, `slow request ${what}`, ms);
  }

  /** A run of a periodic task took `ms`. */
  task(name: string, ms: number): void {
    if (ms <= SLOW_TASK_MS) return;
    const what = clip(name, 80);
    this.#record('task', `task ${what}`, TASK_LINE_MS, `slow task ${what}`, ms);
  }

  /** The loop's timer fired `ms` late. */
  lag(ms: number): void {
    if (ms <= LAG_MS) return;
    this.#record('lag', 'lag', LAG_LINE_MS, 'loop lag', ms);
  }

  /** A timer every second that says how late it fired; returns what stops it. */
  watchLoop(): () => void {
    let due = this.#now() + LAG_TICK_MS;
    const timer = setInterval(() => {
      const now = this.#now();
      this.lag(now - due);
      due = now + LAG_TICK_MS;
    }, LAG_TICK_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  /** How many of each in the last hour. */
  summary(): ServerLoad {
    const minute = Math.floor(this.#now() / MINUTE);
    return {
      slowRequests: this.#count('request', minute),
      loopLags: this.#count('lag', minute),
      slowTasks: this.#count('task', minute),
      since: this.since,
    };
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
