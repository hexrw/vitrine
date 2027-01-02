// A list and what its chosen line leads to, one line between them: the frame of the Skills page's
// two views, and of any page that is a list with details. The width is the person's to drag and is
// kept in this browser. Where the frame is too narrow for both, one shows at a time, or, with
// `under`, the list alone, which then draws the detail under its own line. It loads with the pages
// that use it, never with the shell. The line drags as the column's own does (app-sidebar.tsx).
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useRootScale } from '@/hooks/use-root-scale';
import { readStored, writeStored } from '@/hooks/use-stored';
import { COLUMN } from '@/lib/glossary';
import {
  type DetailPlace,
  detailPlace,
  LIST_DETAIL,
  listDetailKey,
  listDetailWidth,
  listDragged,
} from '@/lib/list-detail';

/** The line between them: drags the list's width, kept once let go; a double click resets it. */
function ListDivider({
  width,
  frame,
  onDrag,
  onWidth,
}: {
  width: number;
  /** The frame's width now, in px. */
  frame: () => number;
  /** The width while it is dragged. */
  onDrag: (px: number) => void;
  /** The width it is left at; null for its own. */
  onWidth: (px: number | null) => void;
}): ReactNode {
  const drag = useRef<{ x: number; from: number; px: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const end = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d && d.px !== d.from) onWidth(d.px);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator that drags (no <hr>)
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={COLUMN.resizeList}
      aria-valuenow={width}
      aria-valuemin={LIST_DETAIL.min}
      aria-valuemax={LIST_DETAIL.max}
      title={COLUMN.resizeHint}
      tabIndex={0}
      data-slot="list-divider"
      data-dragging={dragging ? '' : undefined}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        // From the width on screen: a narrow frame shows less than what was kept.
        const from = listDragged(width, frame());
        drag.current = { x: event.clientX, from, px: from };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d) return;
        d.px = listDragged(d.from + event.clientX - d.x, frame());
        onDrag(d.px);
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={(event) => {
        const next = listDetailKey(event.key, event.shiftKey, width, frame());
        if (next === null) return;
        event.preventDefault();
        onWidth(next);
      }}
      className="relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-border after:absolute after:inset-y-0 after:left-1/2 after:w-3 after:-translate-x-1/2 hover:bg-input data-dragging:bg-ring"
    />
  );
}

export function ListDetail({
  list,
  detail,
  open,
  keep,
  from = LIST_DETAIL.from,
  under = false,
}: {
  /** The list; a function hears whether it draws the open detail under its own line now. */
  list: ReactNode | ((inline: boolean) => ReactNode);
  detail: ReactNode;
  /** A line is open: in a narrow frame its detail takes the list's place. */
  open: boolean;
  /** Where the dragged width is kept in this browser (localStorage). */
  keep: string;
  /** The frame's width in px, at the usual text size, from which both show. */
  from?: number;
  /** In a frame narrower than that, at a desk, the list draws the detail under its line. */
  under?: boolean;
}): ReactNode {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [place, setPlace] = useState<DetailPlace | null>(null);
  const phone = usePhoneLayout();
  const scale = useRootScale();
  const [width, setWidth] = useState(() => listDetailWidth(readStored(keep)));
  const listBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!box) return;
    const measure = () =>
      setPlace(detailPlace({ width: box.clientWidth, from: from * scale, under, phone }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box, from, scale, under, phone]);
  const drawn = typeof list === 'function' ? list(place === 'under') : list;
  return (
    <div ref={setBox} data-list-detail={place} className="flex min-h-0 min-w-0 flex-1">
      {place === 'beside' && (
        <>
          <div
            ref={listBox}
            data-slot="list-panel"
            style={{ width: `${width}px`, maxWidth: `calc(100% - ${LIST_DETAIL.detail + 1}px)` }}
            className="flex h-full min-h-0 shrink-0 overflow-auto"
          >
            {drawn}
          </div>
          <ListDivider
            width={width}
            frame={() => box?.clientWidth ?? 0}
            onDrag={(px) => {
              if (listBox.current) listBox.current.style.width = `${px}px`;
            }}
            onWidth={(px) => {
              setWidth(px ?? LIST_DETAIL.width);
              writeStored(keep, px === null ? '' : String(px));
            }}
          />
          <div
            data-slot="detail-panel"
            className="flex h-full min-h-0 min-w-0 flex-1 overflow-auto"
          >
            {detail}
          </div>
        </>
      )}
      {/* The list stays mounted while its detail has the place, so Back finds it as it was. */}
      {place && place !== 'beside' && (
        <div className={place === 'page' && open ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'}>
          {drawn}
        </div>
      )}
      {place === 'page' && open && <div className="flex min-h-0 min-w-0 flex-1">{detail}</div>}
    </div>
  );
}
