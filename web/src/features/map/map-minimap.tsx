// The whole map in a corner of a wide window, while the window shows only a part of it: the regions,
// a dot for each session that waits for the person, and a frame round what one sees. A press goes
// there, a drag takes the frame along. It gives way to the card one works with. Drawn once for each
// change of the map; while the map moves only the frame does. The keys and a reader have Fit and the
// list for it (docs/map.md).
import type { Rect } from '@shared/map-layout';
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { centred, rectInWindow, seenOf } from '@/lib/map/camera';
import { coversIt, frameIn, SMALL_MAP, smallMap } from '@/lib/map/minimap';
import type { Scene } from '@/lib/map/scene';
import type { Point } from '@/lib/zoom';
import type { MapCamera } from './map-camera';
import { useFollowed } from './map-overlay';
import { onColours, readPaint } from './map-paint';

/** In a window narrower than this it would hide too much of the map itself. */
const FROM_WIDTH = 640;

/** Whether the window shows less than the whole map. */
function partly(camera: MapCamera, bounds: Rect | null): boolean {
  const { width, height } = camera.size;
  if (!bounds || width < FROM_WIDTH) return false;
  const at = rectInWindow(camera.now, bounds);
  return at.x < -1 || at.y < -1 || at.x + at.w > width + 1 || at.y + at.h > height + 1;
}

export function Minimap({
  camera,
  scene,
  card,
}: {
  camera: MapCamera;
  scene: Scene;
  /** The card of the session in focus. */
  card: Rect | undefined;
}): ReactNode {
  /** In a hand it stays, wherever that takes the map: it would vanish in the middle of a drag. */
  const [held, setHeld] = useState(false);
  const shown = useFollowed(
    camera,
    () =>
      partly(camera, scene.bounds) &&
      !(card && coversIt(rectInWindow(camera.now, card), camera.size)),
    Object.is,
  );
  return (shown || held) && scene.bounds ? (
    <Small camera={camera} scene={scene} bounds={scene.bounds} onHeld={setHeld} />
  ) : null;
}

function Small({
  camera,
  scene,
  bounds,
  onHeld,
}: {
  camera: MapCamera;
  scene: Scene;
  bounds: Rect;
  onHeld: (held: boolean) => void;
}): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const { x, y, w, h } = bounds;

  useLayoutEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext('2d');
    if (!surface || !ctx) return;
    const draw = () => {
      const paint = readPaint(surface.parentElement ?? surface);
      const density = Math.min(2, window.devicePixelRatio || 1);
      surface.width = SMALL_MAP.width * density;
      surface.height = SMALL_MAP.height * density;
      ctx.scale(density, density);
      const { rect } = smallMap({ x, y, w, h });
      for (const r of scene.regions) {
        const at = rect(r.rect);
        ctx.globalAlpha = r.kind === 'team' ? 0.4 : 0.22;
        ctx.fillStyle = (r.kind === 'team' && paint.icon[r.color]) || paint.soft;
        ctx.beginPath();
        ctx.roundRect(at.x, at.y, Math.max(2, at.w), Math.max(2, at.h), 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = paint.waiting;
      for (const n of scene.nodes) {
        if (!n.waits) continue;
        const at = rect(n.rect);
        ctx.beginPath();
        ctx.arc(at.x + at.w / 2, at.y + at.h / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    draw();
    return onColours(draw);
  }, [scene, x, y, w, h]);

  useEffect(() => {
    const put = () => {
      const at = frameIn(smallMap({ x, y, w, h }).rect(seenOf(camera.now, camera.size)));
      if (!frame.current) return;
      Object.assign(frame.current.style, {
        transform: `translate(${at.x}px, ${at.y}px)`,
        width: `${at.w}px`,
        height: `${at.h}px`,
      });
    };
    put();
    return camera.follow(put);
  }, [camera, x, y, w, h]);

  /** From the pointer to the frame's middle; null: not held. */
  const grip = useRef<Point | null>(null);
  const go = (event: PointerEvent<HTMLDivElement>, begins: boolean) => {
    const box = event.currentTarget.getBoundingClientRect();
    const p = { x: event.clientX - box.left - 1, y: event.clientY - box.top - 1 };
    const { rect, back } = smallMap({ x, y, w, h });
    if (begins) {
      const seen = rect(seenOf(camera.now, camera.size));
      const on = p.x >= seen.x && p.x <= seen.x + seen.w && p.y >= seen.y && p.y <= seen.y + seen.h;
      // Held where it is pressed; a press beside it brings its middle there.
      grip.current = on
        ? { x: seen.x + seen.w / 2 - p.x, y: seen.y + seen.h / 2 - p.y }
        : { x: 0, y: 0 };
    }
    if (!grip.current) return;
    const to = back({ x: p.x + grip.current.x, y: p.y + grip.current.y });
    camera.move(centred({ ...to, w: 0, h: 0 }, camera.now.zoom, camera.size));
  };
  const end = () => {
    grip.current = null;
    onHeld(false);
  };
  return (
    <div
      aria-hidden="true"
      data-map-over=""
      data-map-small=""
      // A session in a hand would go under it, and its place with it.
      className="absolute right-2 bottom-2 cursor-pointer touch-none overflow-hidden rounded-lg border border-border bg-card shadow-(--lift-shadow) in-[[data-arranging]]:pointer-events-none in-[[data-arranging=node]]:opacity-0"
      onPointerDown={(event) => {
        // Ctrl and a click is a Mac's right click, whose menu keeps the end of the press to itself.
        if (event.button !== 0 || event.ctrlKey) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onHeld(true);
        go(event, true);
      }}
      onPointerMove={(event) => go(event, false)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <canvas ref={canvas} className="block" style={SMALL_MAP} />
      <div
        ref={frame}
        data-map-small-frame=""
        className="pointer-events-none absolute top-0 left-0 rounded-[2px] border border-foreground bg-foreground/5"
      />
    </div>
  );
}
