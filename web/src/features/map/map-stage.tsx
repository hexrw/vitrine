// The map's window: the canvas, over it the cards in one layer with one transform, and the hands
// that move both. A wheel's notch and a pinch zoom, two fingers on a trackpad and a drag move, as in
// the screenshot viewer (lib/zoom.ts). A press chooses a session, a second one goes to it, a right
// click opens its row's menu, Shift chooses several; the same is done by the keys (map-page.tsx).
import type { Rect } from '@shared/map-layout';
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { type Camera, pan, pinch, toMap, zoomTo } from '@/lib/map/camera';
import type { MapNode, MapRegion, Scene } from '@/lib/map/scene';
import { under } from '@/lib/map/view';
import { cn } from '@/lib/utils';
import { type Point, type WheelIntent, wheelIntent, wheelPan, wheelZoomFactor } from '@/lib/zoom';
import type { MapCamera } from './map-camera';
import { type Drawing, drawMap, drawOver, headAt, strips } from './map-canvas';
import { onColours, type Paint, readPaint } from './map-paint';
import type { MapView } from './use-map-view';

/** So far a press may wander and still be one. */
const SLOP = 4;
/** The pointer rests so long on a session before its lines show. */
const POINT_MS = 120;
const DENSITY_MOST = 2;

export type Hit = { node: MapNode } | { region: MapRegion } | null;

export function MapStage({
  camera,
  scene,
  view,
  drawing,
  cards,
  onPress,
  onFrame,
  onEnter,
  onMenu,
  onPoint,
  lowered,
  children,
}: {
  camera: MapCamera;
  scene: Scene;
  view: MapView;
  drawing: Omit<Drawing, 'paint' | 'cards' | 'scene'>;
  cards: ReactNode;
  /** `more`: with Shift, for a choice of several. */
  onPress: (hit: Hit, more: boolean) => void;
  /** Shift and a drag: all that the frame touches. */
  onFrame: (part: Rect) => void;
  onEnter: (hit: Hit) => void;
  onMenu: (node: MapNode, at: Point) => void;
  /** The session the pointer rests on. */
  onPoint: (key: string | null) => void;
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
  const now = useRef<Omit<Drawing, 'paint'>>({ ...drawing, scene, cards: new Set() });
  const step = useRef(view.step);

  // What is drawn next follows each pass; the layer's transform goes with its cards' new size.
  useLayoutEffect(() => {
    now.current = { ...drawing, scene, cards: new Set(view.cards) };
    step.current = view.step;
    if (layer.current) layer.current.style.transform = layerAt(camera.now, view.step);
    camera.redraw();
  });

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
      if (layer.current) {
        layer.current.style.transform = layerAt(cam, step.current);
        layer.current.style.willChange = moving ? 'transform' : '';
      }
      if (paint.current) {
        const drawing = { ...now.current, paint: paint.current };
        drawMap(ctx, cam, camera.size, density, drawing);
        const any =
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
      camera.move(
        intent === 'zoom'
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

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys and a reader have the list beside it
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div
      ref={stage}
      data-map-stage={view.level}
      className={cn(
        'absolute inset-x-0 bottom-0 touch-none select-none overflow-hidden bg-background data-[dragging]:cursor-grabbing',
        lowered ? 'top-11' : 'top-0',
      )}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || onTop(event)) return;
        const at = pointIn(event.currentTarget, event);
        if (event.shiftKey && event.pointerType === 'mouse') {
          start.current = at;
          moved.current = false;
          framed.current = at;
          return;
        }
        fingers.current.set(event.pointerId, at);
        if (fingers.current.size === 1) {
          start.current = at;
          moved.current = false;
        }
        const two = pair();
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
          el.style.cursor = hit ? 'pointer' : '';
          point(hit && 'node' in hit ? hit.node.key : null);
          return;
        }
        if (!moved.current && !wandered(at, start.current) && fingers.current.size === 1) return;
        if (!moved.current) {
          moved.current = true;
          point(null);
          el.dataset.dragging = '';
        }
        if (!el.hasPointerCapture(event.pointerId)) el.setPointerCapture(event.pointerId);
        fingers.current.set(event.pointerId, at);
        const two = pair();
        if (two && hold.current) camera.move(pinch(hold.current.cam, hold.current.from, two));
        else camera.move(pan(camera.now, { x: at.x - before.x, y: at.y - before.y }));
      }}
      onPointerUp={(event) => {
        const el = event.currentTarget;
        if (framed.current) endFrame(el, event.pointerId, pointIn(el, event));
        fingers.current.delete(event.pointerId);
        hold.current = null;
        delete event.currentTarget.dataset.dragging;
      }}
      onPointerCancel={(event) => {
        if (framed.current) endFrame(event.currentTarget, event.pointerId);
        fingers.current.delete(event.pointerId);
        hold.current = null;
        delete event.currentTarget.dataset.dragging;
      }}
      onPointerLeave={() => point(null)}
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        // A drag's end is no press.
        if (moved.current || onTop(event)) return;
        const hit = hitAt(pointIn(event.currentTarget, event));
        if (event.detail > 1 && !event.shiftKey) onEnter(hit);
        else onPress(hit, event.shiftKey);
      }}
      onContextMenu={(event) => {
        if (onTop(event)) return;
        event.preventDefault();
        const hit = hitAt(pointIn(event.currentTarget, event));
        if (hit && 'node' in hit) onMenu(hit.node, { x: event.clientX, y: event.clientY });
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
