import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { Item } from '@shared/types';
import { ChevronLeft, ChevronRight, ExternalLink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { type KeyboardEvent, type ReactElement, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { fileUrl } from '@/lib/files';
import { cn } from '@/lib/utils';
import { percent, type Size } from '@/lib/zoom';
import { useZoom } from './use-zoom';

export interface Shot {
  item: Item;
  /** The section it hangs in; null on a page without sections. */
  section: string | null;
}

/**
 * A control's name and key on hover or focus. A tooltip takes Escape before the
 * dialog does; here it closes the lightbox too, so one Escape is always enough.
 * (Close has none: the lightbox opens with focus on it.)
 */
function Tip({
  label,
  onEscape,
  children,
}: {
  label: string;
  onEscape: () => void;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent onEscapeKeyDown={onEscape}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Where a shot is: "3 of 7 in Assignments tab", or "3 of 29" on a page without sections. */
function position(shots: readonly Shot[], index: number): string {
  const here = shots[index];
  if (!here) return '';
  const same = shots.filter((s) => s.section === here.section);
  const n = same.indexOf(here) + 1;
  return here.section ? `${n} of ${same.length} in ${here.section}` : `${n} of ${same.length}`;
}

/**
 * Screenshots at full size, one at a time, through the whole page in order.
 * Wheel, pinch, double-click, the buttons and + - 0 1 zoom; drag, two fingers
 * or the arrows pan. Arrows step between shots while the picture fits across;
 * Escape closes; focus stays inside and the page behind does not scroll. A
 * long page opens at the screen's width, from its top.
 */
export function Lightbox({
  shots,
  index,
  open,
  onIndexChange,
  onClose,
}: {
  shots: readonly Shot[];
  /** The shot shown, kept after closing so focus can return to its tile. */
  index: number;
  open: boolean;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const here = shots[index];
  const item = here?.item;
  const count = shots.length;
  const src = item?.objectKey ? fileUrl(item.objectKey) : null;
  // The picture's own size; read from the file when the item does not say.
  const [loaded, setLoaded] = useState<{ src: string; size: Size } | null>(null);
  const image: Size | null =
    item?.width && item.height
      ? { width: item.width, height: item.height }
      : loaded && loaded.src === src
        ? loaded.size
        : null;

  const step = (by: number) => {
    if (count === 0) return;
    onIndexChange((index + by + count) % count);
  };

  const zoom = useZoom({
    image,
    viewKey: `${item?.id ?? 'none'}:${open}`,
    onStep: step,
    onClose,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const { key } = event;
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      if (zoom.arrow(key)) event.preventDefault();
      return;
    }
    const action =
      key === '+' || key === '='
        ? zoom.zoomIn
        : key === '-' || key === '_'
          ? zoom.zoomOut
          : key === '0'
            ? zoom.zoomFit
            : key === '1'
              ? zoom.zoomActual
              : null;
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const name = item?.title || 'Screenshot';
  const view = zoom.view;
  const shown = view ? percent(view.scale) : null;
  const section = here?.section;
  const strip = section !== undefined ? shots.filter((s) => s.section === section) : [];

  return (
    <DialogPrimitive.Root
      open={open && item !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="lightbox-overlay fixed inset-0 z-50 bg-black/92" />
        <DialogPrimitive.Content
          className="lightbox stage fixed inset-0 z-50 grid grid-rows-[auto_minmax(0,1fr)_auto] text-stage-foreground outline-none"
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // Back to the screenshot last looked at, wherever the lightbox was opened from.
            if (!item) return;
            const tile = document.querySelector<HTMLElement>(`[data-shot="${item.id}"]`);
            if (tile) {
              event.preventDefault();
              tile.focus();
            }
          }}
          {...(item?.caption ? {} : { 'aria-describedby': undefined })}
        >
          <div className="glass-dark m-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-4 py-2.5 sm:m-3">
            <div className="min-w-0 flex-1 sm:basis-60">
              <DialogPrimitive.Title className="truncate font-semibold">
                {name}
              </DialogPrimitive.Title>
              <p className="text-stage-muted text-xs">
                <span aria-live="polite">{position(shots, index)}</span>
                {zoom.pannable && (
                  <span className="max-sm:hidden"> · Drag or use the arrows to pan; 0 fits</span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 max-sm:order-2 max-sm:w-full">
              {count > 1 && (
                <>
                  <Tip label="Previous (←)" onEscape={onClose}>
                    <Button
                      variant="stage"
                      size="icon-sm"
                      onClick={() => step(-1)}
                      aria-keyshortcuts="ArrowLeft"
                      aria-label="Previous"
                    >
                      <ChevronLeft aria-hidden="true" />
                    </Button>
                  </Tip>
                  <Tip label="Next (→)" onEscape={onClose}>
                    <Button
                      variant="stage"
                      size="icon-sm"
                      onClick={() => step(1)}
                      aria-keyshortcuts="ArrowRight"
                      aria-label="Next"
                    >
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  </Tip>
                </>
              )}
              {/* biome-ignore lint/a11y/useSemanticElements: a toolbar group of buttons, not a form's fieldset */}
              <div role="group" aria-label="Zoom" className="flex items-center gap-1">
                <Tip label="Zoom out (−)" onEscape={onClose}>
                  <Button
                    variant="stage"
                    size="icon-sm"
                    onClick={zoom.zoomOut}
                    disabled={!view || zoom.smallest}
                    aria-keyshortcuts="-"
                    aria-label="Zoom out"
                  >
                    <ZoomOut aria-hidden="true" />
                  </Button>
                </Tip>
                <Tip label="Fit or 100% (double-click the picture)" onEscape={onClose}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={zoom.zoomToggle}
                    disabled={!view}
                    aria-label={`Zoom ${shown ?? ''}%. Switch between fit and 100%`}
                    className="min-w-12 px-1.5 text-xs tabular-nums"
                  >
                    {shown === null ? '–' : `${shown}%`}
                  </Button>
                </Tip>
                <Tip label="Zoom in (+)" onEscape={onClose}>
                  <Button
                    variant="stage"
                    size="icon-sm"
                    onClick={zoom.zoomIn}
                    disabled={!view || zoom.largest}
                    aria-keyshortcuts="+"
                    aria-label="Zoom in"
                  >
                    <ZoomIn aria-hidden="true" />
                  </Button>
                </Tip>
                <Tip label="Fit the whole picture (0)" onEscape={onClose}>
                  <Button
                    variant="stage"
                    size="sm"
                    onClick={zoom.zoomFit}
                    disabled={!view}
                    aria-pressed={zoom.fit}
                    aria-keyshortcuts="0"
                    className="max-sm:hidden"
                  >
                    Fit
                  </Button>
                </Tip>
                <Tip label="Actual size (1)" onEscape={onClose}>
                  <Button
                    variant="stage"
                    size="sm"
                    onClick={zoom.zoomActual}
                    disabled={!view}
                    aria-pressed={zoom.actual}
                    aria-keyshortcuts="1"
                    className="max-sm:hidden"
                  >
                    100%
                  </Button>
                </Tip>
              </div>
              {src && (
                <Button variant="stage" size="sm" asChild>
                  <a href={src} target="_blank" rel="noopener" className="no-underline">
                    <ExternalLink aria-hidden="true" />
                    <span className="max-sm:sr-only">Open the file</span>
                  </a>
                </Button>
              )}
            </div>
            {/* On a phone the close button joins the title's row; the controls wrap below. */}
            <DialogPrimitive.Close asChild>
              <Button
                ref={closeRef}
                variant="stage"
                size="icon-sm"
                aria-label="Close"
                className="max-sm:order-1"
              >
                <X aria-hidden="true" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div
            ref={zoom.areaRef}
            className={cn(
              'relative min-h-0 touch-none select-none overflow-hidden',
              zoom.pannable && (zoom.dragging ? 'cursor-grabbing' : 'cursor-grab'),
            )}
            {...zoom.handlers}
          >
            <div
              ref={zoom.boxRef}
              className="pointer-events-none absolute inset-x-4 top-0 bottom-2"
            >
              {src && (
                <img
                  key={src}
                  src={src}
                  alt={name}
                  draggable={false}
                  decoding="async"
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (!item?.width || !item.height) {
                      setLoaded({ src, size: { width: naturalWidth, height: naturalHeight } });
                    }
                  }}
                  className="absolute top-0 left-0 max-w-none origin-top-left select-none"
                  style={{
                    width: image?.width,
                    height: image?.height,
                    transform: view
                      ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
                      : undefined,
                    visibility: view ? 'visible' : 'hidden',
                    // Past 300% each pixel shows as a square, to read a UI's pixels.
                    imageRendering: view && view.scale >= 3 ? 'pixelated' : 'auto',
                    transition: zoom.animate
                      ? 'transform var(--duration-ui) var(--ease-out-soft)'
                      : 'none',
                  }}
                />
              )}
            </div>
          </div>
          <div className="px-2 pb-2 sm:px-3 sm:pb-3">
            {item?.caption && (
              <DialogPrimitive.Description className="mx-auto mb-2 max-w-[80ch] text-center text-sm text-stage-muted">
                {item.caption}
              </DialogPrimitive.Description>
            )}
            {strip.length > 1 && (
              <ol
                aria-label={section ? `Screenshots in ${section}` : 'Screenshots'}
                className="glass-dark mx-auto flex w-fit max-w-full gap-1.5 overflow-x-auto rounded-2xl p-1.5 [scrollbar-width:thin]"
              >
                {strip.map((s) => {
                  const at = shots.indexOf(s);
                  const key = s.item.thumbKey ?? s.item.objectKey;
                  return (
                    <li key={s.item.id} className="shrink-0">
                      <button
                        type="button"
                        aria-label={s.item.title || 'Screenshot'}
                        aria-current={at === index ? 'true' : undefined}
                        onClick={() => onIndexChange(at)}
                        className="block h-12 overflow-hidden rounded-lg opacity-60 outline-none ring-white transition-[opacity,transform] hover:opacity-100 focus-visible:ring-2 active:scale-95 aria-[current=true]:opacity-100 aria-[current=true]:ring-2"
                      >
                        {key && (
                          <img
                            src={fileUrl(key)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-auto max-w-32 object-cover object-top"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
