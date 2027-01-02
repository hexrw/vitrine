// The stills the page holds while all screens show (docs/map.md, "All screens"): what each session's
// tile shows, from the server's answers and from the stream of those that are live, when it was last
// looked at, and which to ask for next. Who draws them follows here, outside React. Fetched by
// features/map/use-stills.ts.
import type { MapPreviewEvent, MapStill } from '@shared/types';
import type { MapNode } from './scene';
import { agedFrom, type Shown, stillOf, type Wanted } from './still';

interface Held {
  still: Shown | null;
  /** When it was last looked at. */
  at: number;
}

export class Stills {
  readonly #held = new Map<string, Held>();
  #live: ReadonlySet<string> = new Set();
  readonly #listeners = new Map<string, Set<() => void>>();
  /** Whoever draws them all: the canvas. */
  readonly #any = new Set<() => void>();

  readonly get = (id: string): Shown | null => this.#held.get(id)?.still ?? null;

  /** When it was last looked at, once that is a while ago; null before, and while it is live. */
  agedFrom(id: string, now: number): number | null {
    const held = this.#held.get(id);
    return held?.still && !this.#live.has(id) ? agedFrom(held.at, now) : null;
  }

  readonly follow = (id: string, fn: () => void): (() => void) => {
    const set = this.#listeners.get(id) ?? new Set();
    this.#listeners.set(id, set.add(fn));
    return () => {
      set.delete(fn);
      if (set.size === 0) this.#listeners.delete(id);
    };
  };

  readonly followAll = (fn: () => void): (() => void) => {
    this.#any.add(fn);
    return () => this.#any.delete(fn);
  };

  take(stills: readonly MapStill[]): void {
    const at = Date.now();
    for (const still of stills) {
      const held = this.#held.get(still.id);
      // Meanwhile it went live, and what it said since is newer.
      if (this.#live.has(still.id) && held?.still) continue;
      if (still.t === 'same' && held) held.at = at;
      else if (still.t !== 'same') this.#put(still.id, still.t === 'none' ? null : still, at);
    }
  }

  /** What the stream says of one that is followed. */
  readonly hear = (event: MapPreviewEvent): void => {
    if (event.t === 'chat' || event.t === 'screen') this.#put(event.id, stillOf(event), Date.now());
  };

  /** Those that are followed from now on. The others were looked at until this moment. */
  readonly nowLive = (ids: ReadonlySet<string>): void => {
    const at = Date.now();
    for (const id of this.#live) {
      const held = this.#held.get(id);
      if (held && !ids.has(id)) held.at = at;
    }
    this.#live = ids;
  };

  /** What to ask for: those in view that are not live, the longest ago first, then all never seen. */
  wanted(
    nodes: readonly MapNode[],
    inView: (node: MapNode) => boolean,
    paneOf: (node: MapNode) => 'chat' | 'terminal',
  ): { wanted: Wanted[]; fresh: boolean } {
    const own = nodes.flatMap((node) => {
      const id = node.session?.id;
      if (!id || (this.#live.has(id) && this.#held.has(id))) return [];
      const held = this.#held.get(id);
      const seen = inView(node);
      if (held && !seen) return [];
      const rank = seen ? (held ? 1 : 0) : 2;
      return [{ id, pane: paneOf(node), v: held?.still?.v || null, rank, at: held?.at ?? 0 }];
    });
    own.sort((a, b) => a.rank - b.rank || a.at - b.at);
    return { wanted: own, fresh: own.some((o) => o.rank !== 1) };
  }

  #put(id: string, still: Shown | null, at: number): void {
    const held = this.#held.get(id);
    this.#held.set(id, { still, at });
    if (!still && !held?.still) return;
    for (const fn of this.#listeners.get(id) ?? []) fn();
    for (const fn of this.#any) fn();
  }
}
