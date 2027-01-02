// The map's camera, outside React: what follows it (the canvas, the cards' layer, the zoom's number)
// subscribes and draws in one frame of the browser, however many events moved it since the last. A
// person's hand ends a flight at once. The sums are in lib/map/camera.ts.
import type { Rect } from '@shared/map-layout';
import { between, type Camera, held, resized } from '@/lib/map/camera';
import type { Size } from '@/lib/zoom';

const FLIGHT_MS = 350;
/** So long after the last move the map is at rest: letters are set anew, the address is kept. */
const REST_MS = 120;

/** Less motion is asked for: what flies goes there at once. */
export const still = (): boolean => {
  const { motion } = document.documentElement.dataset;
  return (
    motion === 'on' ||
    (motion !== 'off' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
};

/** `moving` is false on the one call that says it came to rest. */
type Follower = (cam: Camera, moving: boolean) => void;

export class MapCamera {
  #cam: Camera = { x: 0, y: 0, zoom: 1 };
  #size: Size = { width: 0, height: 0 };
  #bounds: Rect | null = null;
  readonly #followers = new Set<Follower>();
  #frame = 0;
  #flight = 0;
  #way: { from: Camera; to: Camera } | null = null;
  #rest: ReturnType<typeof setTimeout> | undefined;
  /** It may stand where a hand could not put it: see `fly`. */
  #loose = false;
  /** Where it may stand, when that is not a part of the map in sight: see `keepTo`. */
  #keep: ((cam: Camera, size: Size) => Camera) | null = null;
  /** While a sheet covers the rest of it, a window of another size moves nothing by itself. */
  stays = false;

  get now(): Camera {
    return this.#cam;
  }
  /** Where its flight ends; where it is, when there is none. */
  get goal(): Camera {
    return this.#way?.to ?? this.#cam;
  }
  get size(): Size {
    return this.#size;
  }

  follow(fn: Follower): () => void {
    this.#followers.add(fn);
    return () => this.#followers.delete(fn);
  }

  /** The window's size; the middle of what it showed stays in its middle, and a flight goes on. */
  resize(size: Size): void {
    const was = this.#size;
    if (was.width === size.width && was.height === size.height) return;
    this.#size = size;
    if (was.width === 0) return;
    if (this.stays) {
      this.#put(this.#cam);
      return;
    }
    const way = this.#way;
    this.#way = way && { from: resized(way.from, was, size), to: resized(way.to, was, size) };
    this.#put(resized(this.#cam, was, size));
  }

  /** What the whole map takes up; a part of it always stays in sight. */
  bound(bounds: Rect | null): void {
    this.#bounds = bounds;
  }

  /** Holds it in another way than by the map's bounds: all screens have an edge of their own. */
  keepTo(keep: ((cam: Camera, size: Size) => Camera) | null): void {
    this.#keep = keep;
  }

  /** Goes there at once; what the hand does, and where the page opens. */
  move(cam: Camera): void {
    this.#land();
    this.#loose = false;
    this.#put(cam);
  }

  /**
   * Flies there; at once where less motion is asked for. `loose`: also so far that little of the map
   * is left in sight, for as long as something covers the rest of the window.
   */
  fly(to: Camera, still: boolean, loose = false): void {
    this.#land();
    this.#loose = loose;
    if (still) {
      this.#put(to);
      return;
    }
    this.#way = { from: this.#cam, to };
    const start = performance.now();
    const step = (at: number) => {
      const way = this.#way;
      if (!way) return;
      const t = Math.min(1, Math.max(0, (at - start) / FLIGHT_MS));
      this.#flight = t < 1 ? requestAnimationFrame(step) : 0;
      if (t === 1) this.#way = null;
      this.#put(between(way.from, way.to, t, this.#size));
    };
    this.#flight = requestAnimationFrame(step);
  }

  /** Draws what follows once more, the camera as it is: the sessions or the theme changed. */
  redraw(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      for (const fn of this.#followers) fn(this.#cam, this.#rest !== undefined);
    });
  }

  stop(): void {
    this.#land();
    if (this.#frame) cancelAnimationFrame(this.#frame);
    clearTimeout(this.#rest);
    this.#frame = 0;
    this.#rest = undefined;
  }

  #land(): void {
    if (this.#flight) cancelAnimationFrame(this.#flight);
    this.#flight = 0;
    this.#way = null;
  }

  #put(cam: Camera): void {
    this.#cam = this.#loose
      ? cam
      : (this.#keep?.(cam, this.#size) ?? held(cam, this.#bounds, this.#size));
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => {
      this.#rest = undefined;
      for (const fn of this.#followers) fn(this.#cam, false);
    }, REST_MS);
    this.redraw();
  }
}
