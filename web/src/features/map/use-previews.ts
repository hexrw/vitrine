// What the nearest sessions show, held outside React so that a message in one redraws that card
// alone. The stream follows the map at rest: while the fingers move nothing is asked, a session that
// left the window leaves the stream once the map stood still for a moment, and a hidden page lets it
// go after a few seconds. Then the server reads nothing for it (docs/map.md).
import type { MapPreviewEvent } from '@shared/types';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { followPreviews } from '@/api/map';
import { seenOf } from '@/lib/map/camera';
import { liveIn, previewsPath } from '@/lib/map/live';
import type { MapNode, Scene } from '@/lib/map/scene';
import type { MapCamera } from './map-camera';

export type Preview = Extract<MapPreviewEvent, { t: 'chat' | 'screen' }>;

/** The map stands still for so long, its own pause after a move included, before others are asked. */
const REST_MS = 280;
const HIDDEN_MS = 5000;
const RETRY_MS = 2000;
/** The server says something every 20 s at least: after this long without a word the line is dead. */
const SILENT_MS = 45_000;

export class Previews {
  readonly #held = new Map<string, Preview>();
  readonly #listeners = new Map<string, Set<() => void>>();

  readonly get = (id: string): Preview | null => this.#held.get(id) ?? null;

  readonly follow = (id: string, fn: () => void): (() => void) => {
    const set = this.#listeners.get(id) ?? new Set();
    this.#listeners.set(id, set.add(fn));
    return () => {
      set.delete(fn);
      if (set.size === 0) this.#listeners.delete(id);
    };
  };

  take(event: MapPreviewEvent): void {
    if (event.t === 'ping') return;
    if (event.t === 'none') this.#drop(event.id);
    else {
      this.#held.set(event.id, event);
      this.#tell(event.id);
    }
  }

  /** What is not followed any more is not shown either: it would stand still and look live. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of [...this.#held.keys()]) if (!ids.has(id)) this.#drop(id);
  }

  #drop(id: string): void {
    if (this.#held.delete(id)) this.#tell(id);
  }

  #tell(id: string): void {
    for (const fn of this.#listeners.get(id) ?? []) fn();
  }
}

/** What this session shows now; null: nothing, or it is not followed. */
export const usePreview = (previews: Previews, id: string | null): Preview | null =>
  useSyncExternalStore(
    (fn) => (id ? previews.follow(id, fn) : () => {}),
    () => (id ? previews.get(id) : null),
  );

/** The page is in sight, or was a moment ago. */
function useInSight(): boolean {
  const [inSight, setInSight] = useState(() => !document.hidden);
  useEffect(() => {
    let timer = 0;
    const look = () => {
      window.clearTimeout(timer);
      if (document.hidden) timer = window.setTimeout(() => setInSight(false), HIDDEN_MS);
      else setInSight(true);
    };
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  return inSight;
}

/**
 * Follows the nearest sessions while `near`, or the `only` one, which a phone's sheet shows; `paneOf`
 * says what each shows.
 */
export function usePreviews(
  camera: MapCamera,
  scene: Scene,
  {
    near,
    chosen,
    only,
    paneOf,
  }: {
    near: boolean;
    chosen: string | null;
    only: string | null;
    paneOf: (node: MapNode) => 'chat' | 'terminal';
  },
): Previews {
  const [previews] = useState(() => new Previews());
  const [path, setPath] = useState<string | null>(null);
  const inSight = useInSight();
  const now = useRef({ near, chosen, only, paneOf, scene });
  useLayoutEffect(() => {
    now.current = { near, chosen, only, paneOf, scene };
  });

  const look = useRef<() => void>(() => {});
  useEffect(() => {
    let timer = 0;
    let still = true;
    const choose = () => {
      window.clearTimeout(timer);
      timer = 0;
      const { near, chosen, only, paneOf, scene } = now.current;
      const own = scene.nodes.filter((n) => n.session && (only === null || n.key === only));
      const live = only ? own : near ? liveIn(own, seenOf(camera.now, camera.size), chosen) : [];
      const ids = (pane: 'chat' | 'terminal') =>
        live.flatMap((n) => (n.session && paneOf(n) === pane ? [n.session.id] : []));
      previews.keepOnly(new Set(live.flatMap((n) => (n.session ? [n.session.id] : []))));
      setPath(previewsPath({ chat: ids('chat'), screen: ids('terminal') }));
    };
    // A wait that runs goes on: with many sessions at work something changes all the time, and
    // starting it anew each time would put the choice off for as long as they work.
    const soon = () => {
      // One that was asked for does not wait for the map, which moves under its sheet.
      if (now.current.only) choose();
      else if (still) timer ||= window.setTimeout(choose, REST_MS);
    };
    look.current = soon;
    soon();
    const unfollow = camera.follow((_cam, moving) => {
      still = !moving;
      if (moving) {
        window.clearTimeout(timer);
        timer = 0;
      } else soon();
    });
    return () => {
      window.clearTimeout(timer);
      unfollow();
    };
  }, [camera, previews]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads through `now` changed
  useEffect(() => look.current(), [scene, near, chosen, only, paneOf]);

  useEffect(() => {
    if (!path || !inSight) return;
    let over = false;
    let timer = 0;
    let line = new AbortController();
    const follow = async () => {
      line = new AbortController();
      const { signal } = line;
      let silent = 0;
      // After a sleep or in another network it may be dead without an end: what stands still then
      // must not look live.
      const heard = () => {
        window.clearTimeout(silent);
        silent = window.setTimeout(() => line.abort(), SILENT_MS);
      };
      heard();
      try {
        await followPreviews(
          path,
          (event) => {
            heard();
            previews.take(event);
          },
          signal,
        );
      } catch {
        // The server restarts, or the line broke: what was shown stays until it answers again.
      }
      window.clearTimeout(silent);
      if (!over) timer = window.setTimeout(follow, RETRY_MS);
    };
    void follow();
    return () => {
      over = true;
      window.clearTimeout(timer);
      line.abort();
    };
  }, [path, inSight, previews]);

  return previews;
}
