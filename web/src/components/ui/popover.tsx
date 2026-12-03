import * as DialogPrimitive from '@radix-ui/react-dialog';
import type * as React from 'react';
import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * shadcn/ui Popover, same parts, built on @radix-ui/react-dialog without a
 * modal (@radix-ui/react-popover is not installed): it opens under its trigger,
 * keeps focus inside while open, and closes on Escape or a click outside.
 */

interface PopoverState {
  trigger: React.RefObject<HTMLButtonElement | null>;
}

const PopoverContext = createContext<PopoverState | null>(null);

function Popover({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <PopoverContext value={{ trigger }}>
      <DialogPrimitive.Root modal={false} open={open} onOpenChange={onOpenChange}>
        {children}
      </DialogPrimitive.Root>
    </PopoverContext>
  );
}

function PopoverTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  const state = useContext(PopoverContext);
  return <DialogPrimitive.Trigger ref={state?.trigger} data-slot="popover-trigger" {...props} />;
}

const GAP = 6;
const EDGE = 8;

function PopoverContent({
  className,
  style,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  const state = useContext(PopoverContext);
  const [place, setPlace] = useState<{ top: number; left: number; minWidth: number } | null>(null);

  useLayoutEffect(() => {
    const el = state?.trigger.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - rect.width - EDGE));
      setPlace({ top: rect.bottom + GAP, left, minWidth: rect.width });
    };
    update();
    window.addEventListener('scroll', update, { passive: true, capture: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [state]);

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Content
        data-slot="popover-content"
        aria-describedby={undefined}
        onInteractOutside={(event) => {
          // A click on the trigger toggles; it is not a click outside.
          const target = event.target;
          if (target instanceof Node && state?.trigger.current?.contains(target)) {
            event.preventDefault();
          }
        }}
        className={cn(
          'glass fixed z-50 max-h-[min(24rem,calc(100dvh-6rem))] w-72 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl p-1 text-popover-foreground outline-none',
          className,
        )}
        style={{
          top: place?.top ?? -9999,
          left: place?.left ?? -9999,
          minWidth: place?.minWidth,
          ...style,
        }}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

const PopoverTitle = DialogPrimitive.Title;

export { Popover, PopoverContent, PopoverTitle, PopoverTrigger };
