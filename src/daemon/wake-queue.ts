// Wakes, one at a time. Every start of a sleeping or exited session goes through one queue in the
// session daemon, whoever asks (a page opening it, the Wake button, `vitrine session wake`, a
// prompt, a resume after a forced restart), with a gap between one start and the next. Ten tabs a
// browser restores at once therefore start ten sessions one after another, not together. A wake
// asked for a session already waiting or starting joins that one instead of queueing twice.

export interface WakeQueueOptions {
  /** After a start has ended (done or failed), the next waits until this much time has passed. */
  gapMs?: number;
  /** Told the ids whose place changed (each waiting one, the one that starts, the one done). */
  onChange?: (ids: readonly string[]) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface Entry<T> {
  id: string;
  run: () => Promise<T>;
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

export class WakeQueue<T> {
  readonly #gapMs: number;
  readonly #onChange: (ids: readonly string[]) => void;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #waiting: Entry<T>[] = [];
  #current: Entry<T> | null = null;
  /** When the last start ended. */
  #lastAt = Number.NEGATIVE_INFINITY;
  #closed: Error | null = null;
  /** The loop that serves the queue runs (one at most). */
  #serving = false;

  constructor(options: WakeQueueOptions = {}) {
    this.#gapMs = Math.max(0, options.gapMs ?? 2000);
    this.#onChange = options.onChange ?? (() => {});
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
  }

  /**
   * Runs `run` once every wake before it has had its turn, and answers what it answers. A
   * session already waiting or starting gets that wake's answer: `run` is not called again.
   */
  enqueue(id: string, run: () => Promise<T>): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed);
    const known = this.#current?.id === id ? this.#current : this.#waiting.find((e) => e.id === id);
    if (known) return known.promise;
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    // A wake nobody waits for (one a page queued) must not end the process when it fails.
    promise.catch(() => {});
    this.#waiting.push({ id, run, promise, resolve, reject });
    this.#onChange([id]);
    if (!this.#serving) void this.#serve();
    return promise;
  }

  /** How many wakes go before this session's: 0 while it starts, null when it has none. */
  ahead(id: string): number | null {
    if (this.#current?.id === id) return 0;
    const at = this.#waiting.findIndex((e) => e.id === id);
    if (at < 0) return null;
    return at + (this.#current ? 1 : 0);
  }

  /** The sessions waiting or starting, in their order. */
  get ids(): string[] {
    return [...(this.#current ? [this.#current.id] : []), ...this.#waiting.map((e) => e.id)];
  }

  /** Refuses every wake still waiting (the daemon is stopping); the one starting finishes. */
  close(reason: Error): void {
    this.#closed = reason;
    const left = this.#waiting.splice(0);
    for (const entry of left) entry.reject(reason);
    if (left.length > 0) this.#onChange(left.map((e) => e.id));
  }

  async #serve(): Promise<void> {
    this.#serving = true;
    try {
      for (;;) {
        const entry = this.#closed ? undefined : this.#waiting.shift();
        if (!entry) return;
        // It is next: it shows as starting through the gap, so its page says so.
        this.#current = entry;
        this.#onChange(this.ids);
        const wait = this.#lastAt + this.#gapMs - this.#now();
        if (wait > 0) await this.#sleep(wait);
        if (this.#closed) {
          entry.reject(this.#closed);
          this.#current = null;
          return;
        }
        await this.#run(entry);
      }
    } finally {
      this.#serving = false;
    }
  }

  async #run(entry: Entry<T>): Promise<void> {
    try {
      entry.resolve(await entry.run());
    } catch (error) {
      entry.reject(error);
    } finally {
      this.#lastAt = this.#now();
      this.#current = null;
      this.#onChange([entry.id, ...this.#waiting.map((e) => e.id)]);
    }
  }
}
