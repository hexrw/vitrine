// What lies over the map and keeps its size: at an edge of the window how many wait beyond it, at
// the top the region one is in once its name is out of sight, and under a tile, which has no words,
// what it is. Each follows the camera by itself, so the map's cards make no pass for it.
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { StateShape } from '@/components/state-shape';
import { MAP } from '@/lib/glossary-map';
import { rectInWindow, seenOf } from '@/lib/map/camera';
import { percentOf } from '@/lib/map/levels';
import type { MapNode, MapRegion, Scene } from '@/lib/map/scene';
import { beyond, type Edge } from '@/lib/map/view';
import { cn } from '@/lib/utils';
import type { MapCamera } from './map-camera';
import type { Said } from './use-said';

const CHIP =
  'pointer-events-auto inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border border-border bg-card px-2 text-xs tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3';

/** A small state read from the camera: again at most ten times a second, a pass when it changed. */
function useFollowed<T>(camera: MapCamera, read: () => T, equal: (a: T, b: T) => boolean): T {
  const [value, setValue] = useState(read);
  const now = useRef({ read, equal });
  useEffect(() => {
    now.current = { read, equal };
    setValue((was) => {
      const next = read();
      return equal(was, next) ? was : next;
    });
  });
  useEffect(() => {
    let last = 0;
    return camera.follow((_cam, moving) => {
      const at = performance.now();
      if (moving && at - last < 100) return;
      last = at;
      setValue((was) => {
        const next = now.current.read();
        return now.current.equal(was, next) ? was : next;
      });
    });
  }, [camera]);
  return value;
}

const PLACE: Record<Edge, string> = {
  left: 'left-2 top-1/2 -translate-y-1/2',
  right: 'right-2 top-1/2 -translate-y-1/2',
  top: 'top-2 left-1/2 -translate-x-1/2',
  bottom: 'bottom-2 left-1/2 -translate-x-1/2',
};
const ARROW = { left: ArrowLeft, right: ArrowRight, top: ArrowUp, bottom: ArrowDown } as const;
const EDGES = ['left', 'right', 'top', 'bottom'] as const;

/** How many wait for the person beyond each edge; a press goes to the nearest of them. */
export function EdgeChips({
  camera,
  scene,
  onGo,
}: {
  camera: MapCamera;
  scene: Scene;
  onGo: (node: MapNode) => void;
}): ReactNode {
  const away = useFollowed(
    camera,
    () =>
      beyond(
        scene.nodes.filter((n) => n.waits),
        seenOf(camera.now, camera.size),
      ),
    (a, b) => EDGES.every((e) => a[e].length === b[e].length && a[e][0]?.key === b[e][0]?.key),
  );
  return EDGES.map((edge) => {
    const [first] = away[edge];
    if (!first) return null;
    const Arrow = ARROW[edge];
    const n = away[edge].length;
    return (
      <button
        key={edge}
        type="button"
        data-map-over=""
        data-map-beyond={edge}
        aria-label={MAP.beyond(n, edge)}
        onClick={() => onGo(first)}
        className={cn(CHIP, 'absolute z-10 text-waiting-ink', PLACE[edge])}
      >
        {edge !== 'right' && <Arrow aria-hidden="true" className="size-3" />}
        <StateShape shape="waiting" />
        {n}
        {edge === 'right' && <Arrow aria-hidden="true" className="size-3" />}
      </button>
    );
  });
}

/** The region in the middle of the window, while its own name is above it. */
export function RegionInView({
  camera,
  scene,
  onGo,
}: {
  camera: MapCamera;
  scene: Scene;
  onGo: (region: MapRegion) => void;
}): ReactNode {
  const key = useFollowed(
    camera,
    () => {
      const { now: cam, size } = camera;
      const here = scene.regions.find((r) => {
        const at = rectInWindow(cam, r.rect);
        return (
          at.x <= size.width / 2 &&
          at.x + at.w > size.width / 2 &&
          at.y + 40 * cam.zoom < 0 &&
          at.y + at.h > size.height / 3
        );
      });
      return here?.key ?? null;
    },
    (a, b) => a === b,
  );
  const region = key ? scene.region.get(key) : undefined;
  if (!region) return null;
  return (
    <button
      type="button"
      data-map-over=""
      data-map-here=""
      onClick={() => onGo(region)}
      className={cn(CHIP, 'absolute top-2 left-2 z-10 max-w-64 font-medium')}
    >
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-[3px]"
        style={{ background: `var(--icon-${region.color})` }}
      />
      <span className="truncate">{region.name}</span>
      <span className="text-muted-foreground">{region.count}</span>
    </button>
  );
}

/** What a tile is, under it: a tile has no words of its own. */
export function TileLabel({
  camera,
  node,
  said,
}: {
  camera: MapCamera;
  node: MapNode;
  said: Said | null;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const put = () => {
      const el = ref.current;
      if (!el) return;
      const at = rectInWindow(camera.now, node.rect);
      const { width, height } = camera.size;
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      const x = Math.min(width - w - 8, Math.max(8, at.x + at.w / 2 - w / 2));
      const under = at.y + at.h + 8;
      const y = under + h > height - 8 ? at.y - h - 8 : under;
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.style.visibility = at.x + at.w < 0 || at.x > width || at.y > height ? 'hidden' : '';
    };
    put();
    return camera.follow(put);
  });
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-map-label={node.key}
      className="pointer-events-none absolute top-0 left-0 z-10 grid max-w-72 gap-0.5 rounded-lg border border-border bg-card px-2.5 py-1.5 shadow-(--lift-shadow)"
    >
      <span className="flex min-w-0 items-center gap-1.5 font-medium text-sm">
        <StateShape shape={node.shape} />
        <span className="truncate">{node.title}</span>
      </span>
      <span
        className={cn(
          'line-clamp-2 text-xs',
          said?.tone === 'waiting' ? 'text-waiting-ink' : 'text-muted-foreground',
        )}
      >
        {[said?.text ?? node.word, node.project].filter(Boolean).join(' · ')}
      </span>
    </div>
  );
}

/** The zoom as a number, written without a pass of React. */
export function ZoomNumber({ camera }: { camera: MapCamera }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const write = () => {
      const words = MAP.zoom(percentOf(camera.now.zoom));
      if (ref.current && ref.current.textContent !== words) ref.current.textContent = words;
    };
    write();
    return camera.follow(write);
  }, [camera]);
  return <span ref={ref} data-map-zoom="" className="w-9 text-center tabular-nums" />;
}
