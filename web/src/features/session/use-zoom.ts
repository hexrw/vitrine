import {
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  type ArrowKey,
  arrowMeans,
  clampScale,
  clampView,
  fitScale,
  fitView,
  homeView,
  isFit,
  MAX_SCALE,
  nextStop,
  type Point,
  panBy,
  pinchView,
  type Size,
  toggleScale,
  type View,
  type WheelIntent,
  wheelIntent,
  wheelPan,
  wheelZoomFactor,
  zoomAt,
} from '@/lib/zoom';

/** Safari's trackpad pinch: not a wheel event but a gesture event of its own. */
type GestureLike = Event & { scale: number; clientX: number; clientY: number };

type Gesture =
  | { kind: 'pan'; start: View; from: Point; moved: number; pointer: string }
  | { kind: 'pinch'; start: View; from: [Point, Point] };

interface Live {
  view: View | null;
  image: Size | null;
  stage: Size | null;
}

const valid = (size: Size | null): size is Size =>
  size !== null && size.width > 0 && size.height > 0;

/**
 * Zoom and pan for one picture on a stage. `areaRef` takes the pointer, wheel
 * and gesture events; `boxRef` is the box the picture is placed in (its top
 * left is the origin). Both are callback refs: the lightbox's content mounts in
 * a portal a moment after it opens. A new `viewKey` (another shot, a
 * reopening) starts over at the shot's home view.
 */
export function useZoom({
  image,
  viewKey,
  onStep,
  onClose,
}: {
  image: Size | null;
  viewKey: string;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
}) {
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const boxCallback = useCallback((el: HTMLDivElement | null) => {
    boxRef.current = el;
    setBox(el);
  }, []);
  const [stage, setStage] = useState<Size | null>(null);
  const [state, setState] = useState<{ key: string; view: View; animate: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  const ready = valid(image) && valid(stage);
  const own = state?.key === viewKey ? state : null;
  const view =
    ready && image && stage
      ? own
        ? clampView({ ...own.view, scale: clampScale(own.view.scale, image, stage) }, image, stage)
        : homeView(image, stage)
      : null;

  // Handlers read the latest values here; commit() updates it at once, so several
  // wheel events in one frame build on each other.
  const live = useRef<Live>({ view, image, stage });
  const keyRef = useRef(viewKey);
  const actions = useRef({ onStep, onClose });
  useLayoutEffect(() => {
    live.current = { view, image, stage };
    keyRef.current = viewKey;
    actions.current = { onStep, onClose };
  });

  const commit = (next: View, animate = false) => {
    live.current = { ...live.current, view: next };
    setState({ key: keyRef.current, view: next, animate });
  };

  useLayoutEffect(() => {
    if (!box) {
      setStage(null);
      return;
    }
    const measure = () => {
      const next = { width: box.clientWidth, height: box.clientHeight };
      setStage((old) =>
        old && old.width === next.width && old.height === next.height ? old : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);

  const local = (event: { clientX: number; clientY: number }): Point => {
    const rect = boxRef.current?.getBoundingClientRect();
    return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : { x: 0, y: 0 };
  };

  // Wheel and Safari's gestures need listeners that may cancel the page's own zoom and scroll.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reads the latest values through refs
  useEffect(() => {
    if (!area) return;
    let lastWheel: { intent: WheelIntent; at: number } | null = null;
    let pinch: { start: View; at: Point } | null = null;

    const onWheel = (event: WheelEvent) => {
      const { view: v, image: i, stage: s } = live.current;
      if (!v || !i || !s) return;
      event.preventDefault();
      if (pinch) return;
      const intent = wheelIntent(event, lastWheel, event.timeStamp);
      lastWheel = { intent, at: event.timeStamp };
      if (intent === 'zoom') {
        commit(zoomAt(v, v.scale * wheelZoomFactor(event), local(event), i, s));
      } else {
        const by = wheelPan(event);
        commit(panBy(v, by.x, by.y, i, s));
      }
    };
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      const v = live.current.view;
      if (v) pinch = { start: v, at: local(event as GestureLike) };
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const { image: i, stage: s } = live.current;
      if (!pinch || !i || !s) return;
      const scale = pinch.start.scale * (event as GestureLike).scale;
      commit(zoomAt(pinch.start, scale, pinch.at, i, s));
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      pinch = null;
    };

    area.addEventListener('wheel', onWheel, { passive: false });
    area.addEventListener('gesturestart', onGestureStart);
    area.addEventListener('gesturechange', onGestureChange);
    area.addEventListener('gestureend', onGestureEnd);
    return () => {
      area.removeEventListener('wheel', onWheel);
      area.removeEventListener('gesturestart', onGestureStart);
      area.removeEventListener('gesturechange', onGestureChange);
      area.removeEventListener('gestureend', onGestureEnd);
    };
  }, [area]);

  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ at: number; point: Point } | null>(null);

  const onImage = (point: Point) => {
    const { view: v, image: i } = live.current;
    if (!v || !i) return false;
    return (
      point.x >= v.x &&
      point.y >= v.y &&
      point.x <= v.x + i.width * v.scale &&
      point.y <= v.y + i.height * v.scale
    );
  };

  const toggleAt = (point: Point) => {
    const { view: v, image: i, stage: s } = live.current;
    if (!v || !i || !s) return;
    commit(zoomAt(v, toggleScale(v.scale, fitScale(i, s)), point, i, s), true);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const v = live.current.view;
    if (!v) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    const [a, b] = [...pointers.current.values()];
    if (pointers.current.size === 2 && a && b) {
      gesture.current = { kind: 'pinch', start: v, from: [a, b] };
    } else if (pointers.current.size === 1) {
      gesture.current = {
        kind: 'pan',
        start: v,
        from: point,
        moved: 0,
        pointer: event.pointerType,
      };
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    const g = gesture.current;
    const { image: i, stage: s } = live.current;
    if (!g || !i || !s) return;
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (a && b) commit(pinchView(g.start, g.from, [a, b], i, s));
      return;
    }
    const dx = point.x - g.from.x;
    const dy = point.y - g.from.y;
    g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    if (g.moved > 3) {
      if (!dragging) setDragging(true);
      commit(panBy(g.start, dx, dy, i, s));
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = local(event);
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    const [rest] = [...pointers.current.values()];
    if (g?.kind === 'pinch' && rest && live.current.view) {
      // One finger left on the glass carries on panning from where it is.
      gesture.current = {
        kind: 'pan',
        start: live.current.view,
        from: rest,
        moved: Number.POSITIVE_INFINITY,
        pointer: 'touch',
      };
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    setDragging(false);
    if (g?.kind !== 'pan' || event.type === 'pointercancel') return;

    if (g.moved <= 6) {
      // A tap: twice on a touch screen toggles fit and 100%; once beside the picture closes.
      if (g.pointer !== 'mouse') {
        const tap = lastTap.current;
        if (
          tap &&
          event.timeStamp - tap.at < 320 &&
          Math.hypot(tap.point.x - point.x, tap.point.y - point.y) < 30
        ) {
          lastTap.current = null;
          if (onImage(point)) toggleAt(point);
          return;
        }
        lastTap.current = { at: event.timeStamp, point };
      }
      if (!onImage(point)) actions.current.onClose();
      return;
    }
    // A swipe across a picture that fits across: the next or previous shot.
    const { image: i, stage: s } = live.current;
    const dx = point.x - g.from.x;
    const dy = point.y - g.from.y;
    if (
      g.pointer === 'touch' &&
      i &&
      s &&
      arrowMeans('ArrowLeft', g.start, i, s) === 'step' &&
      Math.abs(dx) > 60 &&
      Math.abs(dx) > Math.abs(dy) * 1.5
    ) {
      actions.current.onStep(dx < 0 ? 1 : -1);
    }
  };

  const centre = (): Point =>
    stage ? { x: stage.width / 2, y: stage.height / 2 } : { x: 0, y: 0 };
  const zoomTo = (scale: number) => {
    if (view && image && stage) commit(zoomAt(view, scale, centre(), image, stage), true);
  };

  const fit = ready && image && stage && view ? isFit(view, image, stage) : true;
  const pannable =
    ready && image && stage && view
      ? image.width * view.scale > stage.width + 0.5 ||
        image.height * view.scale > stage.height + 0.5
      : false;

  return {
    areaRef: setArea,
    boxRef: boxCallback,
    view,
    animate: own?.animate ?? false,
    dragging,
    pannable,
    fit,
    actual: view !== null && Math.abs(view.scale - 1) < 1e-3,
    smallest: fit,
    largest: view !== null && view.scale >= MAX_SCALE - 1e-3,
    zoomIn: () => view && zoomTo(nextStop(view.scale, 1)),
    zoomOut: () => view && zoomTo(nextStop(view.scale, -1)),
    zoomFit: () => {
      if (image && stage) commit(fitView(image, stage), true);
    },
    zoomActual: () => zoomTo(1),
    /** Fit and 100% in turn, about the middle: what a double-click does, for a button. */
    zoomToggle: () => toggleAt(centre()),
    /** An arrow key: steps between shots, pans, or (false) means nothing here. */
    arrow: (key: ArrowKey): boolean => {
      if (!view || !image || !stage) return false;
      const means = arrowMeans(key, view, image, stage);
      if (means === 'step') onStep(key === 'ArrowLeft' ? -1 : 1);
      if (means === 'pan') {
        const x = stage.width * 0.15;
        const y = stage.height * 0.15;
        const by = {
          ArrowLeft: [x, 0],
          ArrowRight: [-x, 0],
          ArrowUp: [0, y],
          ArrowDown: [0, -y],
        }[key];
        commit(panBy(view, by[0] ?? 0, by[1] ?? 0, image, stage));
      }
      return means !== 'none';
    },
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick: (event: { clientX: number; clientY: number }) => {
        const point = local(event);
        if (onImage(point)) toggleAt(point);
      },
    },
  };
}
