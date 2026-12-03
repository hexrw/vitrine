import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { Item } from '@shared/types';
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, Minimize2, X } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/files';
import { initialZoom, type Zoom } from '@/lib/shots';
import { cn } from '@/lib/utils';

export interface Shot {
  item: Item;
  /** The section it hangs in; null on a page without sections. */
  section: string | null;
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
 * Arrows step, Escape closes; focus stays inside and the page behind does not
 * scroll. A long page opens at the screen's width, to scroll down.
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
  const stageRef = useRef<HTMLDivElement>(null);
  const [actual, setActual] = useState(false);
  const here = shots[index];
  const item = here?.item;
  const count = shots.length;

  const step = (by: number) => {
    if (count === 0) return;
    setActual(false);
    onIndexChange((index + by + count) % count);
    stageRef.current?.scrollTo({ top: 0, left: 0 });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    }
  };

  const name = item?.title || 'Screenshot';
  const src = item?.objectKey ? fileUrl(item.objectKey) : null;
  const zoom: Zoom = actual
    ? 'actual'
    : initialZoom(
        item?.width ?? null,
        item?.height ?? null,
        window.innerWidth - 32,
        window.innerHeight - 140,
      );
  const section = here?.section;
  const strip = section !== undefined ? shots.filter((s) => s.section === section) : [];

  return (
    <DialogPrimitive.Root
      open={open && item !== undefined}
      onOpenChange={(next) => {
        if (!next) {
          setActual(false);
          onClose();
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="lightbox-overlay fixed inset-0 z-50 bg-black/92" />
        <DialogPrimitive.Content
          className="lightbox fixed inset-0 z-50 grid grid-rows-[auto_minmax(0,1fr)_auto] text-stage-foreground outline-none"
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
            <div className="min-w-0 flex-1 basis-60">
              <DialogPrimitive.Title className="truncate font-semibold">
                {name}
              </DialogPrimitive.Title>
              <p className="text-stage-muted text-xs" aria-live="polite">
                {position(shots, index)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {count > 1 && (
                <>
                  <Button
                    variant="stage"
                    size="icon-sm"
                    onClick={() => step(-1)}
                    aria-keyshortcuts="ArrowLeft"
                    aria-label="Previous"
                    title="Previous"
                  >
                    <ChevronLeft aria-hidden="true" />
                  </Button>
                  <Button
                    variant="stage"
                    size="icon-sm"
                    onClick={() => step(1)}
                    aria-keyshortcuts="ArrowRight"
                    aria-label="Next"
                    title="Next"
                  >
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </>
              )}
              <Button
                variant="stage"
                size="sm"
                aria-pressed={actual}
                onClick={() => setActual((on) => !on)}
              >
                {actual ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                Actual size
              </Button>
              {src && (
                <Button variant="stage" size="sm" asChild>
                  <a href={src} target="_blank" rel="noopener" className="no-underline">
                    <ExternalLink aria-hidden="true" />
                    Open the file
                  </a>
                </Button>
              )}
              <DialogPrimitive.Close asChild>
                <Button
                  ref={closeRef}
                  variant="stage"
                  size="icon-sm"
                  aria-label="Close"
                  title="Close"
                >
                  <X aria-hidden="true" />
                </Button>
              </DialogPrimitive.Close>
            </div>
          </div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a click beside the picture closes, as Escape does */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes from the keyboard */}
          <div
            ref={stageRef}
            className={cn(
              'min-h-0 overflow-auto px-4 pb-2',
              zoom === 'fit' ? 'grid place-items-center' : 'block',
            )}
            onClick={onClose}
          >
            {src && (
              // biome-ignore lint/a11y/useKeyWithClickEvents: "Actual size" does the same from the keyboard
              <img
                key={src}
                src={src}
                alt={name}
                onClick={(event) => {
                  event.stopPropagation();
                  setActual((on) => !on);
                }}
                className={cn(
                  'block',
                  zoom === 'fit' && 'max-h-full max-w-full cursor-zoom-in object-contain',
                  zoom === 'width' && 'mx-auto h-auto max-w-full cursor-zoom-in',
                  zoom === 'actual' && 'mx-auto max-w-none cursor-zoom-out',
                )}
              />
            )}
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
                        onClick={() => {
                          setActual(false);
                          onIndexChange(at);
                        }}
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
