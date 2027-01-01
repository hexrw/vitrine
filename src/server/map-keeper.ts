// Keeps everybody's place on the map right (src/core/map/places.ts, docs/map.md): looked at once as
// the server starts and a moment after something changed. Most changes move nobody, which costs a
// few reads of the store and no write; where one does, the open maps are told by a kind of their
// own (`map`), so no other page asks anything again.
import type { Db } from '../core/db.ts';
import { keepPlaces, type LinkedNow, wantedNow } from '../core/map/places.ts';
import { readLive } from '../core/sessions.ts';
import { timed } from '../core/timed.ts';

/** A moment after the first change, so that what a start writes in several steps is one look. */
const SOON_MS = 300;
/** Never oftener than this: with many sessions at work something changes every second. */
const APART_MS = 2000;
/** And once a minute: a day at rest ends with no change, and a linked computer's are not heard of. */
const EVERY_MS = 60_000;

export interface MapKeeperOptions {
  db: Db;
  /** Tells the open maps that places changed. */
  notify: () => void;
  /** What the linked computers run, as last heard. */
  linked?: () => LinkedNow[];
  live?: () => ReadonlyMap<string, unknown>;
  now?: () => number;
}

export class MapKeeper {
  #every: ReturnType<typeof setInterval> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lookedAt = Number.NEGATIVE_INFINITY;
  #stopped = false;
  /** Who belonged on the map at the last look: while it is the same, nothing is read or written. */
  #last = '';
  readonly #now: () => number;

  constructor(private readonly options: MapKeeperOptions) {
    this.#now = options.now ?? Date.now;
  }

  start(): void {
    this.#every = setInterval(() => this.changed(), EVERY_MS);
    this.#every.unref?.();
    this.changed();
  }

  /** Something changed, anywhere: looked at soon. */
  changed(): void {
    if (this.#timer || this.#stopped) return;
    const wait = Math.max(SOON_MS, this.#lookedAt + APART_MS - this.#now());
    this.#timer = setTimeout(
      () => {
        this.#timer = null;
        this.look();
      },
      Math.min(wait, APART_MS),
    );
    this.#timer.unref?.();
  }

  /** Whether anybody's place changed. */
  look(): boolean {
    const { db, notify, linked, live = readLive } = this.options;
    this.#lookedAt = this.#now();
    try {
      return timed('the map’s places', () => {
        const now = this.#now();
        const wanted = wantedNow(db, { live: live(), linked: linked?.() ?? [], now });
        const who = JSON.stringify(wanted);
        if (who === this.#last) return false;
        const moved = keepPlaces(db, wanted, now);
        this.#last = who;
        if (moved) notify();
        return moved;
      });
    } catch (error) {
      // The store is busy, or closing: the next change looks again.
      console.error('vitrine: the map’s places could not be kept:', error);
      return false;
    }
  }

  stop(): void {
    this.#stopped = true;
    if (this.#every) clearInterval(this.#every);
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
