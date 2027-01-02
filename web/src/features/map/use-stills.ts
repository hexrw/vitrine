// What the tiles show when all screens show (docs/map.md, "All screens"): held outside React, so that a
// still that changed redraws its own tile. All are asked for once, in a few requests, those in view
// first; then those in view every few seconds while the page is in front and the map stands still.
// The twelve followed live (use-previews.ts) are never asked for: what the stream says of them comes
// here too, so a tile looks the same whether it is live or not.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mapStills } from '@/api/map';
import { seenOf } from '@/lib/map/camera';
import type { MapNode, Scene } from '@/lib/map/scene';
import { type Shown, stillsPath } from '@/lib/map/still';
import { Stills } from '@/lib/map/stills-held';
import { touches } from '@/lib/map/view';
import type { MapCamera } from './map-camera';

const EVERY_MS = 4000;
/** After the map came to rest. */
const SOON_MS = 150;
const RETRY_MS = 10_000;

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
