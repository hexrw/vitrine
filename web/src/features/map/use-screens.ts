// All screens (docs/map.md): the map's sessions laid out as a grid that fills the window, when it
// shows and where the camera goes with it. The sums are in lib/map/screens.ts. The order of the tiles
// is made as the grid comes up and kept while one looks, so nothing changes places under the eye; the
// map's own places, and where one looked on it, wait behind it.
import type { Rect } from '@shared/map-layout';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Camera, centred } from '@/lib/map/camera';
import type { MapNode, Scene } from '@/lib/map/scene';
import {
  asScreens,
  atGrid,
  closeTo,
  heldIn,
  opensWithScreens,
  orderOf,
  orderSign,
  type ScreenGroup,
  type Screens,
  screensOf,
  scrolledAs,
  wholeGrid,
} from '@/lib/map/screens';
import type { Size } from '@/lib/zoom';
import { type MapCamera, still } from './map-camera';

const FADE_MS = 180;

/** The grid as it was left by opening a session: Back from there finds it so again. */
let left: { order: readonly ScreenGroup[]; cam: Camera } | null = null;

export interface Grid {
  screens: Screens;
  scene: Scene;
}

interface From {
  camera: MapCamera;
  /** The map, as it is without the grid. */
  map: Scene;
  phone: boolean;
  /** What a search found; null: there is none. Nothing found narrows nothing. */
  hits: readonly MapNode[] | null;
  focus: string | null;
  /** Where the map opens, when it was not anywhere before. */
  home: () => Camera;
}

export interface AllScreens {
  /** Null: the map shows. */
  grid: Grid | null;
  on: boolean;
  /** Shows them, in an order made now. `again`: as they were before a session was opened. */
  show: (again?: boolean) => void;
  /** Back to where the map was, or to `there`. */
  hide: (there?: Camera) => void;
  /** Whether the map opens with them in the window as it is. */
  opens: () => boolean;
  /** All of them again, from one: as far down as that one is. */
  back: () => void;
}

export function useScreens({ camera, map, phone, hits, focus, home }: From): AllScreens {
  const size = useSyncExternalStore(
    useCallback((fn: () => void) => camera.follow(fn), [camera]),
    () => camera.size,
  );
  const [order, setOrder] = useState<readonly ScreenGroup[] | null>(null);
  const on = order !== null;
  const now = useMemo(() => {
    const next = order && orderOf(map.nodes, order);
    return next && order && orderSign(next) !== orderSign(order) ? next : order;
  }, [map.nodes, order]);
  // Somebody came or left: the others keep their order, so this settles at once.
  if (now !== order) setOrder(now);

  const found = hits && hits.length > 0 ? hits : null;
  const sign = found?.map((n) => n.key).join('\n') ?? null;
  const groups = useMemo(() => {
    if (!order || sign === null) return order;
    const among = new Set(sign.split('\n'));
    return order
      .map((g) => ({ key: g.key, nodes: g.nodes.filter((key) => among.has(key)) }))
      .filter((g) => g.nodes.length > 0);
  }, [order, sign]);
  const screens = useMemo(
    () => (groups ? screensOf(groups, size, phone) : null),
    [groups, size, phone],
  );
  const grid = useMemo(
    () => (groups && screens ? { screens, scene: asScreens(map, groups, screens) } : null),
    [groups, screens, map],
  );

  /** Where the map was before the grid came up; null: nowhere yet. */
  const before = useRef<Camera | null>(null);
  const again = useRef<Camera | null>(null);
  const last = useRef<Screens | null>(null);
  const chosen = useRef(focus);
  const homeNow = useRef(home);
  useLayoutEffect(() => {
    chosen.current = focus;
    homeNow.current = home;
  });

  useLayoutEffect(() => {
    const was = last.current;
    last.current = screens;
    if (!screens) {
      camera.keepTo(null);
      if (!was) return;
      camera.move(before.current ?? homeNow.current());
      before.current = null;
      fade();
      return;
    }
    const size = camera.size as Size;
    camera.keepTo((cam, size) => heldIn(screens, cam, size));
    if (!was) {
      camera.move(again.current ?? wholeGrid(screens));
      again.current = null;
      fade();
      return;
    }
    // A sheet has moved it over its tile, and moves it back.
    if (camera.stays) return;
    const { goal } = camera;
    const tile = chosen.current ? screens.tiles.get(chosen.current) : undefined;
    if (atGrid(goal, was)) camera.move(scrolledAs(goal, was, screens, size));
    else camera.move(tile ? closeTo(screens, tile, size) : wholeGrid(screens));
  }, [camera, screens]);

  const kept = useRef(order);
  useLayoutEffect(() => {
    kept.current = order;
  });
  useEffect(
    () => () => {
      left = kept.current && { order: kept.current, cam: camera.goal };
    },
    [camera],
  );

  const nodes = useRef(map.nodes);
  useLayoutEffect(() => {
    nodes.current = map.nodes;
  });
  const show = useCallback(
    (asLeft = false) => {
      if (!last.current) before.current = camera.goal;
      again.current = asLeft ? (left?.cam ?? null) : null;
      setOrder(orderOf(nodes.current, asLeft ? (left?.order ?? null) : null));
    },
    [camera],
  );
  const hide = useCallback((there?: Camera) => {
    if (there) before.current = there;
    setOrder(null);
  }, []);
  const opens = useCallback(
    () => opensWithScreens(screensOf(orderOf(nodes.current, null), camera.size, phone)),
    [camera, phone],
  );
  const back = useCallback(() => {
    const { current: screens } = last;
    if (!screens) return;
    const { size } = camera;
    const tile: Rect | undefined = chosen.current ? screens.tiles.get(chosen.current) : undefined;
    const there = tile ? centred(tile, screens.zoom, size) : { ...camera.goal, zoom: screens.zoom };
    camera.fly(heldIn(screens, there, size), still());
  }, [camera]);
  return { grid, on, show, hide, opens, back };
}

/** The tiles take the map's place, or the other way round: a short fade, where motion is wanted. */
function fade(): void {
  if (still()) return;
  document
    .querySelector('[data-map-stage]')
    ?.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
}
