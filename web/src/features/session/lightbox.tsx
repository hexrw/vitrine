import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { Item } from '@shared/types';
import { type KeyboardEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/files';
import { cn } from '@/lib/utils';

/**
 * Screenshots at full size, one at a time. Arrows step through them, Escape
 * closes; focus stays inside and the page behind does not scroll.
 */
export function Lightbox({
  images,
  index,
  open,
  onIndexChange,
  onClose,
}: {
  images: readonly Item[];
  /** The screenshot shown, kept after closing so focus can return to its tile. */
  index: number;
  open: boolean;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [actual, setActual] = useState(false);
  const item = images[index];
  const count = images.length;

  const step = (by: number) => {
    if (count === 0) return;
    setActual(false);
    onIndexChange((index + by + count) % count);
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
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgb(8_11_15/0.94)]" />
        <DialogPrimitive.Content
          className="fixed inset-0 z-50 grid grid-rows-[minmax(0,1fr)_auto] text-stage-ink outline-none"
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
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a click beside the picture closes, as Escape does */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes from the keyboard */}
          <div
            className={cn(
              'min-h-0 overflow-auto p-5',
              actual ? 'block' : 'grid place-items-center',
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
                  actual
                    ? 'mx-auto max-w-none cursor-zoom-out'
                    : 'max-h-full max-w-full cursor-zoom-in object-contain',
                )}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-stage-line border-t px-5 pt-2.5 pb-3.5">
            <div className="min-w-0 flex-1 basis-60">
              <DialogPrimitive.Title className="break-words font-semibold">
                {name}
              </DialogPrimitive.Title>
              {item?.caption && (
                <DialogPrimitive.Description className="break-words text-stage-soft">
                  {item.caption}
                </DialogPrimitive.Description>
              )}
            </div>
            <span className="text-stage-soft text-sm" aria-live="polite">
              {`${index + 1} of ${count}`}
            </span>
            <div className="flex flex-wrap gap-2">
              {count > 1 && (
                <>
                  <Button variant="stage" onClick={() => step(-1)} aria-keyshortcuts="ArrowLeft">
                    Previous
                  </Button>
                  <Button variant="stage" onClick={() => step(1)} aria-keyshortcuts="ArrowRight">
                    Next
                  </Button>
                </>
              )}
              <Button variant="stage" aria-pressed={actual} onClick={() => setActual((on) => !on)}>
                Actual size
              </Button>
              {src && (
                <Button variant="stage" asChild>
                  <a href={src} target="_blank" rel="noopener" className="no-underline">
                    Open the file
                  </a>
                </Button>
              )}
              <DialogPrimitive.Close asChild>
                <Button ref={closeRef} variant="stage">
                  Close
                </Button>
              </DialogPrimitive.Close>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
