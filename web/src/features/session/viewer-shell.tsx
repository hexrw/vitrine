import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { Item } from '@shared/types';
import { ExternalLink, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { ItemActions } from './item-actions';

/** Where focus goes back to when the viewer closes: the tile or exhibit it was opened from. */
function returnFocus(itemId: number): boolean {
  const target = document.querySelector<HTMLElement>(
    `[data-shot="${itemId}"], [data-item="${itemId}"] :is(button, a)`,
  );
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

/** A menu, a list or a dialog opened from the viewer keeps its keys: Escape closes it, not the viewer. */
const ownsKeys = (target: EventTarget, content: HTMLElement | null) => {
  if (!(target instanceof Element)) return false;
  if (target.closest('[role="menu"], [role="listbox"], [data-slot="select-content"]')) return true;
  const dialog = target.closest('[role="dialog"], [role="alertdialog"]');
  return dialog !== null && dialog !== content;
};

/**
 * Every exhibit opened at full size, one shell for all kinds: the dark stage over the page,
 * a bar with the title, where it is, its tools, Open the file, its menu and Close, the picture
 * or document in the middle, and the caption (and a filmstrip) at the foot. It opens with focus
 * on Close (or on what the body marks `data-autofocus`, such as a playing video), one Escape
 * closes it whatever has focus, and focus goes back to where it was opened from.
 */
export function ViewerShell({
  item,
  open,
  onClose,
  title,
  meta,
  tools,
  file,
  foot,
  onKeyDown,
  children,
}: {
  item: Item | undefined;
  open: boolean;
  onClose: () => void;
  title: string;
  /** The line under the title: where it is, what it is. */
  meta?: ReactNode;
  /** Controls of this kind (zoom, stepping), before Open the file. */
  tools?: ReactNode;
  /** The stored file, opened in a new tab. */
  file?: string | null;
  /** Under the caption: a filmstrip. */
  foot?: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const caption = item?.caption?.trim() || null;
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
          ref={contentRef}
          data-viewer=""
          // One column that may shrink: a long filmstrip scrolls inside it and never widens the stage.
          className="lightbox fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] text-stage-foreground outline-none"
          onKeyDown={(event) => {
            if (ownsKeys(event.target, contentRef.current)) return;
            // A tooltip takes the first Escape before the dialog does: close all the same.
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
              return;
            }
            onKeyDown?.(event);
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const first = contentRef.current?.querySelector<HTMLElement>('[data-autofocus]');
            (first ?? closeRef.current)?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            if (item && returnFocus(item.id)) event.preventDefault();
          }}
          {...(caption ? {} : { 'aria-describedby': undefined })}
        >
          <div className="stage glass-dark m-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-4 py-2.5 sm:m-3">
            <div className="min-w-0 flex-1 sm:basis-60">
              <DialogPrimitive.Title className="truncate font-semibold">
                {title}
              </DialogPrimitive.Title>
              {meta && <p className="truncate text-stage-muted text-xs">{meta}</p>}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:order-2 max-sm:w-full">
              {tools}
              {file && (
                <Button variant="stage" size="sm" asChild>
                  <a href={file} target="_blank" rel="noopener" className="no-underline">
                    <ExternalLink aria-hidden="true" />
                    <span className="max-sm:sr-only">Open the file</span>
                  </a>
                </Button>
              )}
              {item && <ItemActions item={item} />}
            </div>
            {/* On a phone Close joins the title's row; the tools wrap below. */}
            <DialogPrimitive.Close asChild>
              <Button
                ref={closeRef}
                variant="stage"
                size="icon-sm"
                aria-label="Close"
                className="shrink-0 max-sm:order-1"
              >
                <X aria-hidden="true" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="relative min-h-0 min-w-0">{children}</div>
          <div className="stage min-w-0 px-2 pb-2 sm:px-3 sm:pb-3">
            {caption && (
              <DialogPrimitive.Description className="mx-auto mb-2 line-clamp-3 max-w-[80ch] text-center text-sm text-stage-muted">
                {caption}
              </DialogPrimitive.Description>
            )}
            {foot}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
