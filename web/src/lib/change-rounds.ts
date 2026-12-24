// How often a change that names no session has the page ask again (docs/web.md, "Data"). Any other
// process's write to the store comes as such a change, up to one a second, and it makes every live
// answer stale, the board included. So the first is asked for at once and the rest are gathered
// into one round at the end of ROUND_MS. The hosted sessions' list, which holds each session's
// status (busy, waiting, idle), and the settings have rounds of their own, QUICK_ROUND_MS apart
// (isQuick, lib/live.ts). What this page wrote itself is not made to wait: a change that comes during its write or within OWN_MS of the answer is
// taken as its own. Pure: api/live.ts runs it on the browser's timers, and api/client.ts tells it of
// the page's writes.

/** The least time between two rounds for changes that name no session. */
export const ROUND_MS = 10_000;
/** The same for the sessions' statuses and the settings: small answers a person waits for. */
export const QUICK_ROUND_MS = 2000;

/**
 * How long after the server answered a write its changes still come: the server tells of its own at
 * once, of what the session daemon wrote for it within a second, and a session just started says
 * what it does a few seconds later.
 */
export const OWN_MS = 5000;

/** Whether a request writes, by its method. */
export const isWrite = (method: string): boolean => !['GET', 'HEAD'].includes(method.toUpperCase());

/**
 * Whether a write to this address changes what the pages list. A read mark and a chat's draft do
 * not (src/server/follow-routes.ts): made as one reads and types, they must hurry no round.
 */
export const listsChange = (path: string): boolean =>
  !/^\/api\/hosted-sessions\/(read-marks|[^/]+\/chat\/kept-draft)$/.test(path);

/** The page's own writes: whether one runs, or was answered a moment ago. */
export class OwnWrites {
  private running = 0;
  private answeredAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly now: () => number) {}

  /** A write begins; the returned function says it was answered (or failed), once. */
  begin(): () => void {
    this.running++;
    let over = false;
    return () => {
      if (over) return;
      over = true;
      this.running--;
      this.answeredAt = this.now();
    };
  }

  /** Whether a change that comes now may be the page's own doing. */
  recent(): boolean {
    return this.running > 0 || this.now() - this.answeredAt < OWN_MS;
  }
}

export interface ChangeRoundsOptions {
  /** Asks again for the round's answers on screen. */
  ask(): void;
  /** The least time between two rounds. */
  every: number;
  now(): number;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
}

export class ChangeRounds {
  private askedAt = Number.NEGATIVE_INFINITY;
  /** Calls off the round to come; null when none waits. */
  private callOff: (() => void) | null = null;

  constructor(private readonly options: ChangeRoundsOptions) {}

  /** A change that names no session came. `own`: the page's own doing, asked for at once. */
  changed(own = false): void {
    const { every, now, after } = this.options;
    const wait = own ? 0 : this.askedAt + every - now();
    if (wait <= 0) this.askNow();
    // At most a whole round, should the machine's clock have gone back meanwhile.
    else this.callOff ??= after(Math.min(wait, every), () => this.askNow());
  }

  /** A round now, whatever waits: what it gathered is in this one. */
  askNow(): void {
    this.stop();
    this.askedAt = this.options.now();
    this.options.ask();
  }

  /** Lets go of the round to come. */
  stop(): void {
    this.callOff?.();
    this.callOff = null;
  }
}
