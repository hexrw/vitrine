// The map's window: the canvas, over it the cards in one layer with one transform, and the hands
// that move both. A wheel's notch and a pinch zoom, two fingers on a trackpad and a drag move, as in
// the screenshot viewer (lib/zoom.ts). A press chooses a session, a second one goes to it, a right
// click or a finger that stays opens its row's menu, Shift chooses several; the same is done by the keys (map-page.tsx). The
// session in focus is taken along by a drag on it, and a region by its name: where each lands is
// lib/map/arrange.ts. Everywhere else a drag moves the map, and a finger always does.
import { type Rect, regionRect } from '@shared/map-layout';
import { teamRegion } from '@shared/map-regions';
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { menuTriggers } from '@/components/menu-triggers';
import { MAP } from '@/lib/glossary-map';
import { creep, type Held, type Landing, landingOf } from '@/lib/map/arrange';
import { type Camera, pan, pinch, toMap, zoomTo } from '@/lib/map/camera';
import type { MapNode, MapRegion, Scene } from '@/lib/map/scene';
import { atGrid, type Screens } from '@/lib/map/screens';
import { fingerDown, fingerUp, NO_TAPS } from '@/lib/map/taps';
import { under } from '@/lib/map/view';
import { cn } from '@/lib/utils';
import { type Point, type WheelIntent, wheelIntent, wheelPan, wheelZoomFactor } from '@/lib/zoom';
import type { MapCamera } from './map-camera';
import { type Carried, type Drawing, drawMap, drawOver, headAt, strips } from './map-canvas';
import { onMarks } from './map-icon';
import { onColours, type Paint, readPaint } from './map-paint';
import type { MapView } from './use-map-view';

/** So far a press may wander and still be one. */
const SLOP = 4;
/** The pointer rests so long on a session before its lines show. */
const POINT_MS = 120;
const DENSITY_MOST = 2;
/** From near a session is taken by the head of its card, this tall at 100%: under it is its chat. */
const HEAD_PX = 36;

export type Hit = { node: MapNode } | { region: MapRegion } | null;

export function MapStage({
  camera,
  scene,
  grid,
  view,
  drawing,
  cards,
  onPress,
  onFrame,
  onEnter,
  onMenu,
  onPoint,
  onLand,
  joins,
  lowered,
  children,
}: {
  camera: MapCamera;
  scene: Scene;
  /** All screens show: nothing is put elsewhere there, and a wheel scrolls. */
  grid: Screens | null;
  view: MapView;
  drawing: Omit<Drawing, 'paint' | 'cards' | 'scene' | 'names' | 'carried'>;
  cards: ReactNode;
  /** `more`: with Shift, for a choice of several. `at`: where on the map. `when`: the event's time. */
  onPress: (hit: Hit, more: boolean, at: Point, when: number) => void;
  /** Shift and a drag: all that the frame touches. */
  onFrame: (part: Rect) => void;
  onEnter: (hit: Hit, when: number) => void;
  onMenu: (node: MapNode, at: Point) => void;
  /** The session the pointer rests on. */
  onPoint: (key: string | null) => void;
  /** A session or a region was let go over another place. */
  onLand: (held: Held, landing: Landing) => void;
  /** A session let go over a team may join it. */
  joins: boolean;
  /** The search has a row of its own over the map: in it, it would hide a region. */
  lowered: boolean;
  /** What lies over the map and keeps its size: the chips, a tile's words. */
  children?: ReactNode;
}): ReactNode {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** Over the cards, for the lines of the session one points at or chose. */
  const over = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const paint = useRef<Paint | null>(null);
  const names = useRef(new Map<string, Rect>());
  const now = useRef<Omit<Drawing, 'paint'> & { joins: boolean; grid: Screens | null }>({
    ...drawing,
    scene,
    cards: new Set(),
    names: names.current,
    carried: null,
    joins,
    grid,
  });
  const step = useRef(view.step);
  /** What the hand has hold of, and where the pointer is: everything else follows at each frame. */
  const drag = useRef<Drag | null>(null);

  // What is drawn next follows each pass; the layer's transform goes with its cards' new size.
  useLayoutEffect(() => {
    now.current = {
      ...drawing,
      scene,
      cards: new Set(view.cards),
      names: names.current,
      carried: now.current.carried,
      joins,
      grid,
    };
    step.current = view.step;
    if (layer.current) layer.current.style.transform = layerAt(camera.now, view.step);
    camera.redraw();
  });
  // A session's icon or letter that was still on its way as its tile was drawn.
  useEffect(() => onMarks(() => camera.redraw()), [camera]);

  useLayoutEffect(() => {
    const el = stage.current;
    const surface = canvas.current;
    const ctx = surface?.getContext('2d');
    const upper = over.current;
    const top = upper?.getContext('2d');
    if (!el || !surface || !ctx || !upper || !top) return;
    let drawnOver = false;
    paint.current = readPaint(el);
    let density = 1;
    const fit = () => {
      const size = { width: el.clientWidth, height: el.clientHeight };
      density = Math.min(DENSITY_MOST, window.devicePixelRatio || 1);
      for (const c of [surface, upper]) {
        c.width = Math.round(size.width * density);
        c.height = Math.round(size.height * density);
      }
      camera.resize(size);
      // At once: a canvas given a size is empty, and waiting for the next frame would show that.
      draw(camera.now, true);
    };
    const draw = (cam: Camera, moving: boolean) => {
      now.current.carried = drag.current
        ? carriedBy(drag.current, now.current, cam, layer.current, step.current)
        : null;
      if (drag.current) {
        // At the window's edge the map comes along, once the hand has come from elsewhere.
        const by = creep(drag.current.at, camera.size);
        if (!by) drag.current.free = true;
        else if (drag.current.free) camera.move(pan(camera.now, by));
      }
      if (layer.current) {
        layer.current.style.transform = layerAt(cam, step.current);
        layer.current.style.willChange = moving ? 'transform' : '';
      }
      if (paint.current) {
        const drawing = { ...now.current, paint: paint.current };
        drawMap(ctx, cam, camera.size, density, drawing);
        const any =
          drawing.carried !== null ||
          (drawing.over && drawing.lines.length > 0) ||
          strips(drawing.scene, cam, camera.size.width).length > 0;
        if (any || drawnOver) drawOver(top, cam, camera.size, density, drawing);
        drawnOver = any;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    const unfollow = camera.follow(draw);
    const uncolour = onColours(() => {
      paint.current = readPaint(el);
      camera.redraw();
    });
    return () => {
      observer.disconnect();
      unfollow();
      uncolour();
    };
  }, [camera]);

  // React's own wheel listener may not hold the page still.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let last: { intent: WheelIntent; at: number } | null = null;
    const onWheel = (event: WheelEvent) => {
      // What lies in front scrolls itself; a pinch over it still zooms the map, never the page.
      const front = event.target instanceof Element && event.target.closest('[data-map-front]');
      if (front && !event.ctrlKey) return;
      event.preventDefault();
      const at = performance.now();
      const intent = wheelIntent(event, last, at);
      last = { intent, at };
      const cam = camera.now;
      // A wheel's notch goes down the grid as down a page; a pinch goes nearer there too.
      const { grid } = now.current;
      const scrolls = grid !== null && !event.ctrlKey && atGrid(cam, grid);
      camera.move(
        intent === 'zoom' && !scrolls
          ? zoomTo(cam, cam.zoom * wheelZoomFactor(event), pointIn(el, event))
          : pan(cam, wheelPan(event)),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [camera]);

  const hitAt = (p: Point): Hit => {
    const held = strips(scene, camera.now, camera.size.width).find(([, s]) => inside(s, p));
    if (held) return { region: held[0] };
    const node = under(scene.nodes, toMap(camera.now, p));
    if (node) return { node };
    const region = scene.regions.find((r) => headAt(camera.now, r, p));
    return region ? { region } : null;
  };

  /** What a press here would take along. */
  const holdAt = (p: Point): Held | null => {
    if (grid) return null;
    const at = toMap(camera.now, p);
    for (const [key, name] of names.current) {
      const r = inside(name, p) && scene.places.regions.find((r) => r.key === key);
      if (r) return { what: 'region', key, grip: { x: at.x - r.x, y: at.y - r.y } };
    }
    const node = drawing.focus ? scene.node.get(drawing.focus) : undefined;
    if (!node || under(scene.nodes, at) !== node) return null;
    const grip = { x: at.x - node.rect.x, y: at.y - node.rect.y };
    const head = HEAD_PX / view.step;
    return view.level === 'near' && grip.y > head ? null : { what: 'node', key: node.key, grip };
  };
  /** What the last press had under it: until the next one that is what the hand moves, or nothing. */
  const taken = useRef<Held | null>(null);
  const letGo = (lands: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    now.current.carried = null;
    putDown(d);
    if (stage.current) {
      delete stage.current.dataset.arranging;
      stage.current.style.cursor = '';
    }
    if (lands && d.landing) onLand(d.held, d.landing);
    camera.redraw();
  };
  const giveUp = useRef(letGo);
  useEffect(() => {
    giveUp.current = letGo;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopPropagation();
      giveUp.current(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const fingers = useRef(new Map<number, Point>());
  /** What Shift and a drag draw: where it began, in the window. */
  const framed = useRef<Point | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const endFrame = (el: HTMLElement, pointerId: number, to?: Point) => {
    const from = framed.current;
    framed.current = null;
    if (frame.current) frame.current.style.display = 'none';
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    if (!from || !to || !moved.current) return;
    const [a, b] = [toMap(camera.now, from), toMap(camera.now, to)];
    onFrame(between(a, b));
  };
  const hold = useRef<{ cam: Camera; from: readonly [Point, Point] } | null>(null);
  const moved = useRef(false);
  const start = useRef<Point>({ x: 0, y: 0 });
  const resting = useRef<{ key: string | null; timer: number }>({ key: null, timer: 0 });
  const pair = (): readonly [Point, Point] | null => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? [a, b] : null;
  };

  const point = (key: string | null) => {
    if (resting.current.key === key) return;
    window.clearTimeout(resting.current.timer);
    resting.current = {
      key,
      timer: window.setTimeout(() => onPoint(key), key ? POINT_MS : 0),
    };
  };
  useEffect(() => () => window.clearTimeout(resting.current.timer), []);

  const onTop = (event: { target: EventTarget }) =>
    event.target instanceof Element && event.target.closest('[data-map-over], button') !== null;

  // A right click, or a finger that rests where it came down; the keys have their own (map-page.tsx).
  const menu = menuTriggers((el, place) => {
    const at = typeof place === 'object' ? { clientX: place.x, clientY: place.y } : null;
    const hit = at && hitAt(pointIn(el, at));
    if (!hit || !('node' in hit)) return;
    letGo(false);
    // The finger is the menu's from here on: what it does before it lifts moves no map.
    fingers.current.clear();
    onMenu(hit.node, { x: at.clientX, y: at.clientY });
  });

  const taps = useRef(NO_TAPS);
  /** While the click of a lift is told: when the finger lifted, which may be long before. */
  const lifted = useRef<number | null>(null);
  // A finger's click is made here, as it lifts (lib/map/taps.ts), and the browser's own held back:
  // after a swipe it may make none, and the tap would do nothing.
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    menu.onTouchEnd(event);
    const { taps: next, presses } = fingerUp(taps.current, event.timeStamp);
    taps.current = next;
    const finger = event.changedTouches[0];
    if (presses === 0 || !finger || event.defaultPrevented) return;
    event.preventDefault();
    // As a press does by itself: a field that had the focus gives it up, and its keyboard goes.
    event.currentTarget.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
    lifted.current = event.timeStamp;
    event.target.dispatchEvent(
      new window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        view: window,
        detail: presses,
        clientX: finger.clientX,
        clientY: finger.clientY,
      }),
    );
    lifted.current = null;
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys and a reader have the list beside it
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div
      ref={stage}
      data-map-stage={view.level}
      data-map-screens={grid ? '' : undefined}
      className={cn(
        'absolute inset-x-0 bottom-0 touch-none select-none overflow-hidden bg-background data-[dragging]:cursor-grabbing',
        lowered ? 'top-11' : 'top-0',
      )}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        // Nor does a second hand take part while one holds something.
        if (event.button !== 0 || onTop(event) || drag.current) return;
        menu.onPointerDown(event);
        const at = pointIn(event.currentTarget, event);
        if (event.shiftKey && event.pointerType === 'mouse') {
          start.current = at;
          moved.current = false;
          framed.current = at;
          return;
        }
        taken.current =
          event.pointerType !== 'touch' && fingers.current.size === 0 ? holdAt(at) : null;
        fingers.current.set(event.pointerId, at);
        if (fingers.current.size === 1) {
          start.current = at;
          moved.current = false;
        }
        if (event.pointerType === 'touch') {
          taps.current = fingerDown(taps.current, at, fingers.current.size);
        }
        const two = pair();
        if (two) menu.onPointerCancel();
        hold.current = two ? { cam: camera.now, from: two } : null;
      }}
      onPointerMove={(event) => {
        const el = event.currentTarget;
        const at = pointIn(el, event);
        if (framed.current) {
          if (!moved.current && !wandered(at, start.current)) return;
          moved.current = true;
          point(null);
          if (!el.hasPointerCapture(event.pointerId)) el.setPointerCapture(event.pointerId);
          const r = between(framed.current, at);
          if (frame.current) {
            Object.assign(frame.current.style, {
              display: 'block',
              transform: `translate(${r.x}px, ${r.y}px)`,
              width: `${r.w}px`,
              height: `${r.h}px`,
            });
          }
          return;
        }
        const before = fingers.current.get(event.pointerId);
        if (!before) {
          if (event.pointerType !== 'mouse') return;
          const hit = onTop(event) ? null : hitAt(at);
          el.style.cursor = hit ? (holdAt(at) ? 'grab' : 'pointer') : '';
          point(hit && 'node' in hit ? hit.node.key : null);
          return;
        }
        if (!moved.current && !wandered(at, start.current) && fingers.current.size === 1) return;
        if (!moved.current) {
          moved.current = true;
          taps.current = NO_TAPS;
          menu.onPointerCancel();
          point(null);
          if (taken.current) {
            drag.current = { held: taken.current, at, landing: null, free: false, cards: [] };
            el.dataset.arranging = taken.current.what;
            el.style.cursor = 'grabbing';
          } else el.dataset.dragging = '';
        }
        if (!el.hasPointerCapture(event.pointerId)) el.setPointerCapture(event.pointerId);
        fingers.current.set(event.pointerId, at);
        if (taken.current) {
          // Given up with Escape, the hand still moves nothing until it lets go.
          if (!drag.current) return;
          drag.current.at = at;
          camera.redraw();
          return;
        }
        const two = pair();
        if (two && hold.current) camera.move(pinch(hold.current.cam, hold.current.from, two));
        else camera.move(pan(camera.now, { x: at.x - before.x, y: at.y - before.y }));
      }}
      onPointerUp={(event) => {
        const el = event.currentTarget;
        menu.onPointerUp();
        if (framed.current) endFrame(el, event.pointerId, pointIn(el, event));
        if (fingers.current.delete(event.pointerId)) letGo(true);
        hold.current = null;
        delete event.currentTarget.dataset.dragging;
      }}
      onPointerCancel={(event) => {
        menu.onPointerCancel();
        taps.current = NO_TAPS;
        if (framed.current) endFrame(event.currentTarget, event.pointerId);
        if (fingers.current.delete(event.pointerId)) letGo(false);
        hold.current = null;
        delete event.currentTarget.dataset.dragging;
      }}
      onPointerLeave={() => point(null)}
      onTouchEnd={onTouchEnd}
      onClickCapture={menu.onClickCapture}
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        // A drag's end is no press.
        if (moved.current || onTop(event)) return;
        const at = pointIn(event.currentTarget, event);
        const hit = hitAt(at);
        const when = lifted.current ?? event.timeStamp;
        if (event.detail > 1 && !event.shiftKey) onEnter(hit, when);
        else onPress(hit, event.shiftKey, toMap(camera.now, at), when);
      }}
      onContextMenu={(event) => {
        if (!onTop(event)) menu.onContextMenu(event);
      }}
    >
      {/* A reader has the list instead (map-list.tsx). */}
      <div aria-hidden="true" className="contents">
        <canvas ref={canvas} className="absolute inset-0 size-full" />
        <div ref={layer} data-map-cards="" className="absolute top-0 left-0 size-0 origin-top-left">
          {cards}
        </div>
        <canvas ref={over} className="pointer-events-none absolute inset-0 size-full" />
        <div
          ref={frame}
          data-map-frame=""
          className="pointer-events-none absolute top-0 left-0 hidden border border-ring bg-ring/10"
        />
      </div>
      {children}
    </div>
  );
}

interface Drag {
  held: Held;
  /** The pointer, in the window. */
  at: Point;
  landing: Landing | null;
  /** It was away from the window's edge: from now on the edge moves the map. */
  free: boolean;
  /** The card that follows the hand; or those of a region in the hand, pale at its place. */
  cards: HTMLElement[];
}

/** The cards are again as the page has them. */
function putDown(d: Drag): void {
  for (const card of d.cards) {
    card.style.transform = '';
    delete card.dataset.mapHeld;
  }
  d.cards = [];
}

/** So that the cards under the hand look carried: how, map-card.tsx says by `data-map-held`. */
function pickUp(d: Drag, scene: Scene, layer: HTMLElement | null, by: Point): void {
  const { what, key } = d.held;
  const cards = [...(layer?.querySelectorAll<HTMLElement>('[data-map-card]') ?? [])].filter(
    (el) => {
      const own = el.dataset.mapCard ?? '';
      return what === 'node' ? own === key : scene.node.get(own)?.region === key;
    },
  );
  // One that left the window came back without it, and is another element then.
  for (const card of d.cards) if (!cards.includes(card)) delete card.dataset.mapHeld;
  for (const card of cards) {
    if (card.dataset.mapHeld !== what) card.dataset.mapHeld = what;
    if (what === 'node') card.style.transform = `translate(${by.x}px, ${by.y}px)`;
  }
  d.cards = cards;
}

const wordsFor = (landing: Landing, scene: Scene, key: string): string | null => {
  if (landing.can) return null;
  switch (landing.why) {
    case 'taken':
      return MAP.noRoom;
    case 'team':
      return MAP.joins(scene.region.get(teamRegion(landing.team))?.name ?? MAP.region.team);
    case 'other':
      return scene.node.get(key)?.linked ? MAP.staysOn : MAP.staysWith;
    case 'back':
      return null;
  }
};

/** What the hand carries, seen from where the camera is now; its card, if it has one, goes along. */
function carriedBy(
  d: Drag,
  { scene, joins }: { scene: Scene; joins: boolean },
  cam: Camera,
  layer: HTMLElement | null,
  step: number,
): Carried | null {
  const { held } = d;
  const p = toMap(cam, d.at);
  const corner = { x: p.x - held.grip.x, y: p.y - held.grip.y };
  // A region needs room for all of its rows, the free ones too.
  const place = scene.places.regions.find((r) => r.key === held.key);
  const from = held.what === 'node' ? scene.node.get(held.key)?.rect : place && regionRect(place);
  const landing = landingOf(scene.places, scene.region, held, p, joins);
  d.landing = landing;
  if (!from) return null;
  pickUp(d, scene, layer, { x: (corner.x - from.x) * step, y: (corner.y - from.y) * step });
  const at = { ...corner, w: from.w, h: from.h };
  return { held, landing, from, at, words: wordsFor(landing, scene, held.key) };
}

const inside = (r: Rect, p: Point): boolean =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

const wandered = (at: Point, from: Point): boolean =>
  Math.hypot(at.x - from.x, at.y - from.y) > SLOP;

/** The rectangle with these two as corners. */
const between = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

const layerAt = (cam: Camera, step: number): string =>
  `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom / step})`;

function pointIn(el: Element, event: { clientX: number; clientY: number }): Point {
  const box = el.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
