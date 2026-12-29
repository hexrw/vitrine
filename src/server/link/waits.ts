// Whether what waits for the person here changed, for the linked computers that listen quietly
// (docs/computers.md, "Live"). One look serves them all: when something here changed, but at most
// every ten seconds, what waits is read (link/mine.ts) and compared with what it was; only a
// difference is told. With nobody listening nothing is read and no timer runs.
import type { ChangeHub } from '../app.ts';
import type { Mine } from './mine.ts';
import { nextLookIn, QUIET_STORE_LOOK_MS } from './modes.ts';

/**
 * What makes it another list: an entry come, gone or changed. That a session with an open item went
 * to work or came to rest is none.
 */
export function waitsKey({ counts, todo, inbox }: Mine): string {
  const { items, waiting, waitingGone, dialogs, reminders } = todo;
  const entries = [
    counts,
    [items, waiting, waitingGone].map((some) => some.map((i) => [i.record.id, i.record.updatedAt])),
    dialogs.map((d) => [d.session.id, d.kind, d.since, d.asking?.callId ?? d.action]),
    reminders.map((r) => [r.id, r.at, r.state]),
    inbox.map((n) => [n.id, n.latestAt]),
  ];
  return Bun.hash(JSON.stringify(entries)).toString(36);
}

export interface WaitsWatchOptions {
  hub: Pick<ChangeHub, 'subscribe'>;
  /** What waits now, as a key (waitsKey). */
  read: () => Promise<string>;
  everyMs?: number;
  now?: () => number;
}

export class WaitsWatch {
  readonly #options: WaitsWatchOptions & { everyMs: number; now: () => number };
  readonly #told = new Set<() => void>();
  #leave: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #looking = false;
  #again = false;
  #lookedAt: number | null = null;
  #last: string | null = null;

  constructor(options: WaitsWatchOptions) {
    const { everyMs = QUIET_STORE_LOOK_MS, now = Date.now } = options;
    this.#options = { ...options, everyMs, now };
  }

  /** Calls `tell` whenever what waits is another; returns what ends that. */
  watch(tell: () => void): () => void {
    this.#told.add(tell);
    if (this.#leave === null) {
      const { hub } = this.#options;
      this.#leave = hub.subscribe((_, __, only) => only === null && this.#soon(), {
        linked: true,
        quiet: true,
      });
      this.#soon();
    }
    return () => {
      if (!this.#told.delete(tell) || this.#told.size > 0) return;
      this.#leave?.();
      this.#leave = null;
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
      this.#lookedAt = null;
      this.#last = null;
    };
  }

  #soon(): void {
    if (this.#looking) this.#again = true;
    if (this.#looking || this.#timer) return;
    const { now, everyMs } = this.#options;
    const wait = nextLookIn(this.#lookedAt, now(), everyMs);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#look();
    }, wait);
  }

  async #look(): Promise<void> {
    this.#looking = true;
    this.#again = false;
    this.#lookedAt = this.#options.now();
    try {
      const key = await this.#options.read();
      if (this.#leave === null) return;
      const changed = this.#last !== null && this.#last !== key;
      this.#last = key;
      if (changed) for (const tell of [...this.#told]) tell();
    } catch (error) {
      // Nobody listens any more: the server may be stopping, its store closed.
      if (this.#leave !== null)
        console.error('vitrine: what waits here could not be read for a linked computer:', error);
    } finally {
      this.#looking = false;
      if (this.#again && this.#leave !== null) this.#soon();
    }
  }
}
