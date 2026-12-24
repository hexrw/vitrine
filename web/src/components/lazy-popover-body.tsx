// The popover itself, loaded by lazy-popover.tsx: the stock Popover anchored to the trigger the
// page already shows, closing on Escape or a click outside and handing focus back like the stock
// trigger does.
import { type ReactNode, type RefObject, useRef } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

export default function LazyPopoverBody({
  open,
  anchor,
  onOpenChange,
  align,
  className,
  modal,
  children,
}: {
  open: boolean;
  anchor: RefObject<HTMLButtonElement | null>;
  onOpenChange: (open: boolean) => void;
  align: 'start' | 'center' | 'end';
  className?: string;
  modal?: boolean;
  children: ReactNode;
}) {
  const outside = useRef(false);
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal={modal}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        align={align}
        className={className}
        onInteractOutside={(event) => {
          const target = event.target;
          // The trigger toggles it itself; anything else outside closes it and keeps its focus.
          if (target instanceof Node && anchor.current?.contains(target)) event.preventDefault();
          else outside.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!outside.current) anchor.current?.focus();
          outside.current = false;
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
