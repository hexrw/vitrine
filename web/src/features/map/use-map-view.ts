// What React knows of the map's camera: the level, the size letters are set at and which sessions
// are cards. Everything else follows the camera without a pass of React (map-camera.ts). While the
// fingers move it is looked at again some sixteen times a second at most, and a pass happens only
// when one of the three changed.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Camera } from '@/lib/map/camera';
import { seenOf } from '@/lib/map/camera';
import { type Level, levelAt, MOST_CARDS, textStep } from '@/lib/map/levels';
import type { Scene } from '@/lib/map/scene';
import { aFewNew, cardsFor, readyAround, seen } from '@/lib/map/view';
import type { MapCamera } from './map-camera';

export interface MapView {
  level: Level;
  step: number;
  /** The sessions that are cards in the page. */
  cards: readonly string[];
}

const PASS_MS = 60;
/** So many new cards in one pass while the map moves; a dozen at once is a frame one sees missing. */
const FRESH = 6;
const START: MapView = { level: 'far', step: 1, cards: [] };

function viewAt(
  camera: MapCamera,
  scene: Scene,
  most: 'mid' | 'near',
  was: MapView,
  moving: boolean,
): MapView {
  const cam = camera.now;
  const part = seenOf(cam, camera.size);
  const inView = seen(scene.nodes, part).length;
  const level = levelAt(was === START ? null : was.level, cam.zoom, inView, most);
  // While the fingers move, cards are only scaled; at rest their letters are set anew.
  const step = moving && was.cards.length > 0 ? was.step : textStep(cam.zoom);
  let cards: readonly string[] = [];
  if (level !== 'far') {
    const margin = readyAround(camera.size.width) / cam.zoom;
    const next = cardsFor(scene.nodes, part, margin, MOST_CARDS).map((n) => n.key);
    cards = moving ? aFewNew(new Set(was.cards), next, FRESH) : next;
  }
  const same =
    was.level === level &&
    was.step === step &&
    was.cards.length === cards.length &&
    was.cards.every((key, i) => key === cards[i]);
  return same ? was : { level, step, cards };
}

/** `most`: how near the map goes here (lib/map/levels.ts). */
export function useMapView(camera: MapCamera, scene: Scene, most: 'mid' | 'near'): MapView {
  const [view, setView] = useState<MapView>(START);
  const now = useRef({ scene, most });
  const last = useRef(0);
  useLayoutEffect(() => {
    now.current = { scene, most };
    setView((was) => viewAt(camera, scene, most, was, false));
  }, [camera, scene, most]);
  useEffect(
    () =>
      camera.follow((_cam: Camera, moving) => {
        const at = performance.now();
        if (moving && at - last.current < PASS_MS) return;
        last.current = at;
        setView((was) => viewAt(camera, now.current.scene, now.current.most, was, moving));
      }),
    [camera],
  );
  return view;
}
