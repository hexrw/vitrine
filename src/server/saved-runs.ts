// The runs of saved actions the owner started, while they last, and what any run answered, for a few
// minutes. In memory: the owner's own word needs no record, and a run that nobody waits for any more
// must not start after a restart of the server. The desktop app takes them as it takes what sessions
// ask for (desktop-routes.ts), the owner's first.
import { newId } from '../core/db.ts';
import { SILENT_MS } from '../core/system-requests.ts';
import type { DesktopWork, SavedRun, SavedWork, SystemOutcome } from '../shared/types.ts';

/** The app looks every few seconds, and may be busy with another for a minute. */
export const TAKEN_WITHIN_MS = 90_000;
const KEPT_MS = 10 * 60_000;
/** How many of the owner's may wait at once. */
export const RUNS_MAX = 5;
const KEPT_MAX = 50;
/** The most of an answer that is kept; the app cuts it there too. */
export const OUTPUT_MAX = 64 * 1024;

const NOT_TAKEN = 'The desktop app did not take it. Is it open?';
const NO_ANSWER = 'The desktop app took it and never said what came of it.';

interface Held {
  work: SavedWork;
  /** The saved action; null for a text that was only tried. */
  actionId: string | null;
  at: number;
  claimedAt: number | null;
  run: SavedRun;
}

export class SavedRuns {
  readonly #runs = new Map<string, Held>();
  /** What a session's request answered, by the request. */
  readonly #outputs = new Map<string, { at: number; output: string }>();

  constructor(private readonly now: () => number = Date.now) {}

  #settle(): void {
    const now = this.now();
    for (const [id, held] of this.#runs) {
      if (now - held.at > KEPT_MS) this.#runs.delete(id);
      else if (held.run.outcome) continue;
      else if (held.claimedAt === null && now - held.at > TAKEN_WITHIN_MS) {
        held.run = { ...held.run, outcome: 'failed', say: NOT_TAKEN };
      } else if (held.claimedAt !== null && now - held.claimedAt > SILENT_MS) {
        held.run = { ...held.run, outcome: 'failed', say: NO_ANSWER };
      }
    }
    for (const [id, { at }] of this.#outputs) if (now - at > KEPT_MS) this.#outputs.delete(id);
    for (const kept of [this.#runs, this.#outputs]) {
      for (const id of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT_MAX))) {
        kept.delete(id);
      }
    }
  }

  #waiting(): Held[] {
    this.#settle();
    return [...this.#runs.values()].filter((held) => !held.run.outcome && held.claimedAt === null);
  }

  /** How many the app has not taken. */
  waiting(): number {
    return this.#waiting().length;
  }

  /** Puts one up for the app; null when too many wait. */
  start(work: SavedWork, actionId: string | null = null): SavedRun | null {
    if (this.#waiting().length >= RUNS_MAX) return null;
    const run: SavedRun = { id: newId(), outcome: null, say: null, output: null };
    this.#runs.set(run.id, { work, actionId, at: this.now(), claimedAt: null, run });
    return run;
  }

  /** The oldest, handed out once. */
  claim(): DesktopWork | null {
    const [held] = this.#waiting();
    if (!held) return null;
    held.claimedAt = this.now();
    return { id: held.run.id, action: 'run', ...held.work };
  }

  /**
   * What the app says came of one it took: the saved action it was, if any. False for none of the
   * owner's, or one said already.
   */
  end(
    id: string,
    { outcome, say, output }: { outcome: SystemOutcome; say: string | null; output: string | null },
  ): { actionId: string | null } | false {
    this.#settle();
    const held = this.#runs.get(id);
    if (!held || held.claimedAt === null || held.run.outcome) return false;
    held.run = { id, outcome, say, output: output?.slice(0, OUTPUT_MAX) || null };
    return { actionId: held.actionId };
  }

  get(id: string): SavedRun | null {
    this.#settle();
    return this.#runs.get(id)?.run ?? null;
  }

  /** What a session's request answered, for the command that waits for it. */
  keep(request: string, output: string | null): void {
    this.#settle();
    if (output) {
      this.#outputs.set(request, { at: this.now(), output: output.slice(0, OUTPUT_MAX) });
    }
  }

  outputOf(request: string): string | null {
    this.#settle();
    return this.#outputs.get(request)?.output ?? null;
  }
}
