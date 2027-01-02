// What the tiles show when all screens show (docs/map.md, "All screens"): held outside React, so that a
// still that changed redraws its own tile. All are asked for once, in a few requests, those in view
// first; then those in view every few seconds while the page is in front and the map stands still.
// The twelve followed live (use-previews.ts) are never asked for: what the stream says of them comes
// here too, so a tile looks the same whether it is live or not.
import type { MapPreviewEvent, MapStill } from '@shared/types';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mapStills } from '@/api/map';
import { seenOf } from '@/lib/map/camera';
import type { MapNode, Scene } from '@/lib/map/scene';
import { agedFrom, type Shown, stillOf, stillsPath, type Wanted } from '@/lib/map/still';
import { touches } from '@/lib/map/view';
import type { MapCamera } from './map-camera';

const EVERY_MS = 4000;
/** After the map came to rest. */
const SOON_MS = 150;
const RETRY_MS = 10_000;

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

/** What this session's tile shows; null: nothing yet, or no tiles show. */
export const useStill = (stills: Stills | null, id: string | null): Shown | null =>
  useSyncExternalStore(
    (fn) => (stills && id ? stills.follow(id, fn) : () => {}),
    () => (stills && id ? stills.get(id) : null),
  );

/** Keeps the stills of these sessions while `on`. */
export function useStills(
  camera: MapCamera,
  scene: Scene,
  on: boolean,
  paneOf: (node: MapNode) => 'chat' | 'terminal',
): Stills {
  const [stills] = useState(() => new Stills());
  const now = useRef({ scene, paneOf });
  useLayoutEffect(() => {
    now.current = { scene, paneOf };
  });
  useEffect(() => {
    if (!on) return;
    let over = false;
    let timer = 0;
    let moving = false;
    let line: AbortController | null = null;
    const wait = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void look(), ms);
    };
    const look = async () => {
      // A page nobody sees asks for nothing; as it comes back it looks at once.
      if (over || line || moving || document.hidden) return;
      const part = seenOf(camera.now, camera.size);
      const { scene, paneOf } = now.current;
      const { wanted } = stills.wanted(scene.nodes, (n) => touches(n.rect, part), paneOf);
      const path = stillsPath(wanted);
      if (!path) return wait(EVERY_MS);
      line = new AbortController();
      const { signal } = line;
      let next = EVERY_MS;
      try {
        const found = await mapStills(path, signal);
        if (over) return;
        stills.take(found.stills);
        // The rest of them, at once: one that is scrolled to has its still then.
        if (stills.wanted(scene.nodes, () => false, paneOf).fresh) next = 0;
      } catch {
        // The server restarts, or is older than this page: what was shown stays, and says its age.
        next = RETRY_MS;
      }
      line = null;
      if (!over) wait(next);
    };
    wait(0);
    const unfollow = camera.follow((_cam, moves) => {
      // It is called for each redraw too: only coming to rest counts.
      const rested = moving && !moves;
      moving = moves;
      if (rested) wait(SOON_MS);
    });
    const seen = () => {
      if (!document.hidden) wait(0);
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      over = true;
      window.clearTimeout(timer);
      line?.abort();
      unfollow();
      document.removeEventListener('visibilitychange', seen);
    };
  }, [camera, stills, on]);
  return stills;
}
