// A list and what its chosen line leads to, one line between them: the frame of the Skills page's
// two views, and of any page that is a list with details. The width is the person's to drag and is
// kept in this browser. Where the frame is too narrow for both, one shows at a time, or, with
// `under`, the list alone, which then draws the detail under its own line. It loads with the pages
// that use it, never with the shell.
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useRootScale } from '@/hooks/use-root-scale';
import { readStored, writeStored } from '@/hooks/use-stored';
import { COLUMN } from '@/lib/glossary';
import { type DetailPlace, detailPlace, LIST_DETAIL, listDetailWidth } from '@/lib/list-detail';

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
  const panel = usePanelRef();
  const [width] = useState(() => listDetailWidth(readStored(keep)));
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
        <ResizablePanelGroup
          orientation="horizontal"
          className="min-h-0"
          onLayoutChanged={(_, meta) => {
            const px = panel.current?.getSize().inPixels;
            if (meta.isUserInteraction && px) writeStored(keep, String(Math.round(px)));
          }}
        >
          <ResizablePanel
            id="list"
            panelRef={panel}
            defaultSize={`${width}px`}
            minSize={`${LIST_DETAIL.min}px`}
            maxSize={`${LIST_DETAIL.max}px`}
            groupResizeBehavior="preserve-pixel-size"
            className="flex h-full min-h-0"
          >
            {drawn}
          </ResizablePanel>
          <ResizableHandle
            aria-label={COLUMN.resizeList}
            title={COLUMN.resizeHint}
            disableDoubleClick
            onDoubleClick={() => {
              writeStored(keep, '');
              panel.current?.resize(`${LIST_DETAIL.width}px`);
            }}
            className="after:w-3 focus-visible:ring-2 focus-visible:ring-offset-0 data-[separator=active]:bg-ring data-[separator=hover]:bg-input"
          />
          <ResizablePanel
            id="detail"
            minSize={`${LIST_DETAIL.detail}px`}
            className="flex h-full min-h-0"
          >
            {detail}
          </ResizablePanel>
        </ResizablePanelGroup>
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
