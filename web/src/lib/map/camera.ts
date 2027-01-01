// The map's camera: which part of the map the window shows, and how large. It lives outside React
// (features/map/map-camera.ts): while the fingers move, only a transform and the canvas change.
// Plain numbers. docs/map.md.
import type { Rect } from '@shared/map-layout';
import type { Point, Size } from '../zoom';

/** The map's origin in the window (CSS px), and CSS px per unit of the map. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 2.5;
/** Round the map when all of it shows. */
const FIT_MARGIN = 24;
/** All of a small map is shown no larger than this, so its cards are read and not shouted. */
const FIT_MOST = 1;
/** So much of the window, at least, keeps showing the map: it cannot be pushed out of sight. */
const KEEP = 0.25;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export const clampZoom = (zoom: number): number => clamp(zoom, MIN_ZOOM, MAX_ZOOM);

export const toWindow = (cam: Camera, p: Point): Point => ({
  x: p.x * cam.zoom + cam.x,
  y: p.y * cam.zoom + cam.y,
});

export const toMap = (cam: Camera, p: Point): Point => ({
  x: (p.x - cam.x) / cam.zoom,
  y: (p.y - cam.y) / cam.zoom,
});

/** A rectangle of the map, in the window. */
export const rectInWindow = (cam: Camera, r: Rect): Rect => ({
  ...toWindow(cam, r),
  w: r.w * cam.zoom,
  h: r.h * cam.zoom,
});

/** The part of the map the window shows. */
export const seenOf = (cam: Camera, size: Size): Rect => ({
  ...toMap(cam, { x: 0, y: 0 }),
  w: size.width / cam.zoom,
  h: size.height / cam.zoom,
});

/** Keeps a part of the map in the window. */
export function held(cam: Camera, bounds: Rect | null, size: Size): Camera {
  if (!bounds) return cam;
  const axis = (at: number, start: number, length: number, room: number) => {
    const from = start * cam.zoom;
    const long = length * cam.zoom;
    const keep = Math.min(long, room * KEEP);
    return clamp(at, keep - from - long, room - keep - from);
  };
  return {
    x: axis(cam.x, bounds.x, bounds.w, size.width),
    y: axis(cam.y, bounds.y, bounds.h, size.height),
    zoom: cam.zoom,
  };
}

/** Zooms, keeping what is under `at` where it is. */
export function zoomTo(cam: Camera, zoom: number, at: Point): Camera {
  const next = clampZoom(zoom);
  const k = next / cam.zoom;
  return { x: at.x - (at.x - cam.x) * k, y: at.y - (at.y - cam.y) * k, zoom: next };
}

export const pan = (cam: Camera, by: Point): Camera => ({
  x: cam.x + by.x,
  y: cam.y + by.y,
  zoom: cam.zoom,
});

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Two fingers: what was under them stays under them. */
export function pinch(
  start: Camera,
  from: readonly [Point, Point],
  to: readonly [Point, Point],
): Camera {
  const before = apart(...from);
  const zoom = clampZoom(before > 0 ? (start.zoom * apart(...to)) / before : start.zoom);
  const k = zoom / start.zoom;
  const [a, b] = [middle(...from), middle(...to)];
  return { x: b.x - (a.x - start.x) * k, y: b.y - (a.y - start.y) * k, zoom };
}

/** The same view in a window of another size: what stood in its middle stays there. */
export const resized = (cam: Camera, from: Size, to: Size): Camera => ({
  ...cam,
  x: cam.x + (to.width - from.width) / 2,
  y: cam.y + (to.height - from.height) / 2,
});

/** A rectangle in the middle of the window, at this zoom. */
export const centred = (rect: Rect, zoom: number, size: Size): Camera => ({
  x: size.width / 2 - (rect.x + rect.w / 2) * zoom,
  y: size.height / 2 - (rect.y + rect.h / 2) * zoom,
  zoom,
});

/** The whole of a rectangle, in the middle of the window. */
export function fit(rect: Rect | null, size: Size, most = FIT_MOST): Camera {
  if (!rect) return { x: FIT_MARGIN, y: FIT_MARGIN, zoom: 1 };
  const zoom = clamp(
    Math.min((size.width - 2 * FIT_MARGIN) / rect.w, (size.height - 2 * FIT_MARGIN) / rect.h, most),
    MIN_ZOOM,
    MAX_ZOOM,
  );
  return centred(rect, zoom, size);
}

/**
 * The same zoom, moved so that no more than `margin` beyond the map shows: one goes to a session at
 * its edge without half a window of nothing beside it. Along a side where all of it fits, the middle.
 */
export function filled(cam: Camera, bounds: Rect | null, size: Size, margin = 48): Camera {
  if (!bounds) return cam;
  const r = rectInWindow(cam, bounds);
  const axis = (at: number, length: number, room: number) => {
    if (length + 2 * margin <= room) return (room - length) / 2 - at;
    if (at > margin) return margin - at;
    const end = at + length;
    return end < room - margin ? room - margin - end : 0;
  };
  return {
    ...cam,
    x: cam.x + axis(r.x, r.w, size.width),
    y: cam.y + axis(r.y, r.h, size.height),
  };
}

/** The least the camera has to move for a card to stand whole in the window, `margin` from its edge. */
export function reveal(cam: Camera, rect: Rect, size: Size, margin = 24): Camera {
  const r = rectInWindow(cam, rect);
  const axis = (at: number, length: number, room: number) => {
    if (length + 2 * margin > room) return (room - length) / 2 - at;
    if (at < margin) return margin - at;
    if (at + length > room - margin) return room - margin - length - at;
    return 0;
  };
  return pan(cam, { x: axis(r.x, r.w, size.width), y: axis(r.y, r.h, size.height) });
}

/**
 * The camera on its way from one place to another, `t` from 0 to 1: the zoom changes by the same
 * share in each step, and the middle of the window goes straight.
 */
export function between(a: Camera, b: Camera, t: number, size: Size): Camera {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const eased = 1 - (1 - t) ** 3;
  const zoom = a.zoom * (b.zoom / a.zoom) ** eased;
  const half = { x: size.width / 2, y: size.height / 2 };
  const [from, to] = [toMap(a, half), toMap(b, half)];
  // As far along as the zoom is, so that what one flies to stays in sight.
  const way =
    Math.abs(b.zoom - a.zoom) < 1e-6 ? eased : (1 / zoom - 1 / a.zoom) / (1 / b.zoom - 1 / a.zoom);
  const at = { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way };
  return { x: half.x - at.x * zoom, y: half.y - at.y * zoom, zoom };
}

/** The camera as the address keeps it: the middle of the window on the map, and the zoom in percent. */
export function toAddress(cam: Camera, size: Size): string {
  const at = toMap(cam, { x: size.width / 2, y: size.height / 2 });
  return `${Math.round(at.x)},${Math.round(at.y)},${Math.round(cam.zoom * 1000) / 10}`;
}

/** The camera an address names in a window of this size; null when it names none. */
export function fromAddress(at: string | undefined, size: Size): Camera | null {
  const parts = at?.split(',').map(Number) ?? [];
  const [x, y, percent] = parts;
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  if (x === undefined || y === undefined || !percent || percent <= 0) return null;
  return centred({ x, y, w: 0, h: 0 }, clampZoom(percent / 100), size);
}
