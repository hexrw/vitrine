// Zoom and pan in the lightbox: where the picture sits on the stage, and how gestures move it.
import { initialZoom } from './shots';

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The picture's top-left corner on the stage (CSS px) and its scale (CSS px per image px). */
export interface View {
  x: number;
  y: number;
  scale: number;
}

/** 800%: enough to count pixels in a retina shot. */
export const MAX_SCALE = 8;

/** The levels the buttons and the + and - keys step through. */
export const STOPS = [0.05, 0.1, 0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

const EPS = 1e-3;
/** Wheel events closer together than this belong to one gesture. */
const GESTURE_MS = 200;

const valid = (size: Size) => size.width > 0 && size.height > 0;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The scale at which the whole picture fits the stage; a small picture stays at 100%. */
export function fitScale(image: Size, stage: Size): number {
  if (!valid(image) || !valid(stage)) return 1;
  return Math.min(1, stage.width / image.width, stage.height / image.height);
}

/** A scale inside the limits: no smaller than fit, no larger than 800%. */
export function clampScale(scale: number, image: Size, stage: Size): number {
  return clamp(scale, fitScale(image, stage), MAX_SCALE);
}

/** Along each axis, a picture smaller than the stage is centred; a larger one never shows a gap at its edge. */
export function clampView(view: View, image: Size, stage: Size): View {
  const axis = (at: number, length: number, room: number) =>
    length <= room ? (room - length) / 2 : clamp(at, room - length, 0);
  return {
    x: axis(view.x, image.width * view.scale, stage.width),
    y: axis(view.y, image.height * view.scale, stage.height),
    scale: view.scale,
  };
}

/** The whole picture, centred. */
export function fitView(image: Size, stage: Size): View {
  return clampView({ x: 0, y: 0, scale: fitScale(image, stage) }, image, stage);
}

/** How a shot opens: whole, or a long page at the stage's width from its top (see initialZoom). */
export function homeView(image: Size, stage: Size): View {
  if (initialZoom(image.width, image.height, stage.width, stage.height) !== 'width') {
    return fitView(image, stage);
  }
  const scale = Math.min(1, stage.width / image.width);
  return clampView({ x: 0, y: 0, scale }, image, stage);
}

/** Zooms to `scale`, keeping the image point under `at` (stage px) where it is. */
export function zoomAt(view: View, scale: number, at: Point, image: Size, stage: Size): View {
  const next = clampScale(scale, image, stage);
  const k = next / view.scale;
  return clampView(
    { x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k, scale: next },
    image,
    stage,
  );
}

/** Moves the picture by a distance in stage px, as far as its edges allow. */
export function panBy(view: View, dx: number, dy: number, image: Size, stage: Size): View {
  return clampView({ x: view.x + dx, y: view.y + dy, scale: view.scale }, image, stage);
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Two fingers: the scale follows the change in their distance, and the image
 * point that was under their midpoint follows the midpoint.
 */
export function pinchView(
  start: View,
  from: readonly [Point, Point],
  to: readonly [Point, Point],
  image: Size,
  stage: Size,
): View {
  const before = distance(from[0], from[1]);
  const ratio = before > 0 ? distance(to[0], to[1]) / before : 1;
  const scale = clampScale(start.scale * ratio, image, stage);
  const k = scale / start.scale;
  const m0 = midpoint(from[0], from[1]);
  const m1 = midpoint(to[0], to[1]);
  return clampView(
    { x: m1.x - (m0.x - start.x) * k, y: m1.y - (m0.y - start.y) * k, scale },
    image,
    stage,
  );
}

/** The next zoom level up or down from `scale`. */
export function nextStop(scale: number, direction: 1 | -1): number {
  if (direction > 0) return STOPS.find((s) => s > scale * (1 + EPS)) ?? Math.max(scale, MAX_SCALE);
  return [...STOPS].reverse().find((s) => s < scale * (1 - EPS)) ?? scale;
}

/** Double-click: to 100% from anywhere else and back to fit; a picture that fits at 100% toggles 100% and 200%. */
export function toggleScale(scale: number, fit: number): number {
  if (fit >= 1 - EPS) return scale >= 2 - EPS ? 1 : 2;
  return Math.abs(scale - 1) < EPS ? fit : 1;
}

/** Whether the whole picture shows. */
export function isFit(view: View, image: Size, stage: Size): boolean {
  return Math.abs(view.scale - fitScale(image, stage)) < EPS;
}

/** The zoom as a whole percentage. */
export function percent(scale: number): number {
  return Math.round(scale * 100);
}

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

/**
 * What an arrow key does: left and right step between shots while the picture
 * fits across the stage and pan once it is wider; up and down pan a picture
 * taller than the stage.
 */
export function arrowMeans(
  key: ArrowKey,
  view: View,
  image: Size,
  stage: Size,
): 'step' | 'pan' | 'none' {
  const across = image.width * view.scale > stage.width + 0.5;
  const down = image.height * view.scale > stage.height + 0.5;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return across ? 'pan' : 'step';
  return down ? 'pan' : 'none';
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}

export type WheelIntent = 'zoom' | 'pan';

/**
 * A pinch (which browsers send as a wheel with ctrl) and a mouse wheel's notch
 * zoom; a trackpad's two-finger scroll pans. A gesture keeps the intent it
 * started with, so a fast flick never turns into a zoom halfway.
 */
export function wheelIntent(
  event: WheelLike,
  previous: { intent: WheelIntent; at: number } | null,
  now: number,
): WheelIntent {
  if (event.ctrlKey) return 'zoom';
  if (previous && now - previous.at < GESTURE_MS) return previous.intent;
  if (event.deltaMode !== 0) return 'zoom';
  if (event.deltaX !== 0) return 'pan';
  return Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50 ? 'zoom' : 'pan';
}

const pixels = (delta: number, mode: number) => delta * (mode === 1 ? 16 : mode === 2 ? 400 : 1);

/** How much one wheel event zooms: about 20% a mouse notch; a pinch follows the fingers. */
export function wheelZoomFactor(
  event: Pick<WheelLike, 'deltaY' | 'deltaMode' | 'ctrlKey'>,
): number {
  const px = clamp(pixels(event.deltaY, event.deltaMode), -200, 200);
  return Math.exp(-px * (event.ctrlKey ? 0.01 : 0.002));
}

/** How far a scroll moves the picture: the content follows the fingers. */
export function wheelPan(event: Pick<WheelLike, 'deltaX' | 'deltaY' | 'deltaMode'>): Point {
  return { x: -pixels(event.deltaX, event.deltaMode), y: -pixels(event.deltaY, event.deltaMode) };
}
