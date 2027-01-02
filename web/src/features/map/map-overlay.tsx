// What lies over the map and keeps its size: in a narrow window how many wait beyond each edge, and
// under a tile, which has no words, what it is. Each follows the camera by itself, so the map's cards make no pass for it.
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { StateShape } from '@/components/state-shape';
import { MAP } from '@/lib/glossary-map';
import { rectInWindow, seenOf } from '@/lib/map/camera';
import { percentOf } from '@/lib/map/levels';
import { SMALL_FROM } from '@/lib/map/minimap';
import type { MapNode, Scene } from '@/lib/map/scene';
import { atGrid, type Screens, shownIn } from '@/lib/map/screens';
import { beyond } from '@/lib/map/view';
import { cn } from '@/lib/utils';
import type { MapCamera } from './map-camera';
import type { Said } from './use-said';

const CHIP =
  'inline-flex h-7 max-w-full items-center gap-1.5 px-2 text-xs tabular-nums outline-none first:rounded-l-lg last:rounded-r-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11 pointer-coarse:px-3';

/** A small state read from the camera: again at most ten times a second, a pass when it changed. */
export function useFollowed<T>(
  camera: MapCamera,
  read: () => T,
  equal: (a: T, b: T) => boolean,
): T {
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

const ARROW = { left: ArrowLeft, right: ArrowRight, top: ArrowUp, bottom: ArrowDown } as const;
const EDGES = ['left', 'right', 'top', 'bottom'] as const;

/**
 * How many wait for the person beyond each edge; a press goes to the nearest of them. Where there is
 * room for the small map its dots say it, and these would say it once more, over the cards.
 */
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
        camera.size.width < SMALL_FROM ? scene.nodes.filter((n) => n.waits) : [],
        seenOf(camera.now, camera.size),
      ),
    (a, b) => EDGES.every((e) => a[e].length === b[e].length && a[e][0]?.key === b[e][0]?.key),
  );
  // Together in a corner: in the middle of its edge a chip stood on a card's words.
  return (
    // One chip for all four: a region's edge ran on between two like a line between two sessions.
    <div className="absolute bottom-2 left-2 z-10 flex divide-x divide-border rounded-lg border border-border bg-card shadow-(--lift-shadow) empty:hidden">
      {EDGES.map((edge) => {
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
            className={cn(CHIP, 'text-waiting-ink')}
          >
            <Arrow aria-hidden="true" className="size-3" />
            <StateShape shape="waiting" />
            {n}
          </button>
        );
      })}
    </div>
  );
}

/** Where not all screens fit: how many of them stand in the window, and which come first. */
export function ShownLine({
  camera,
  scene,
  screens,
  phone,
}: {
  camera: MapCamera;
  scene: Scene;
  screens: Screens;
  phone: boolean;
}): ReactNode {
  const shown = useFollowed(
    camera,
    () =>
      atGrid(camera.now, screens) ? shownIn(scene.nodes, seenOf(camera.now, camera.size)) : null,
    Object.is,
  );
  if (shown === null || screens.fits) return null;
  return (
    <p
      data-map-shown=""
      className="pointer-events-none absolute right-2 bottom-2 z-10 rounded-lg border border-border bg-card px-2 py-1 text-muted-foreground text-xs tabular-nums shadow-(--lift-shadow)"
    >
      {phone ? MAP.shown(shown, scene.nodes.length) : MAP.shownFirst(shown, scene.nodes.length)}
    </p>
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
      className="pointer-events-none absolute top-0 left-0 z-10 grid max-w-72 in-[[data-arranging]]:hidden gap-0.5 rounded-lg border border-border bg-card px-2.5 py-1.5 shadow-(--lift-shadow)"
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
