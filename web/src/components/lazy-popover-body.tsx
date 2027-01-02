// The popover itself, loaded by lazy-popover.tsx: the stock Popover anchored to the trigger the
// page already shows, closing on Escape or a click outside and handing focus back like the stock
// trigger does. What it holds may be a chunk of its own and come after it opened: its first field
// takes the focus then, as it would have had it been there.
import { type ReactNode, type RefObject, useRef } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { lateFocus } from '@/lib/late-focus';

/** What the focus goes to first in a popover: a field or a control, links aside, as in the stock one. */
const FIRST =
  'input:not(:disabled, [type="hidden"]), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex^="-"], a)';

/** The popover's box, from its opening on: its first field takes the focus when it comes later. */
function focusLate(box: HTMLDivElement | null): (() => void) | undefined {
  if (!box) return;
  const observer = new MutationObserver(() => {
    const field = box.querySelector<HTMLElement>(FIRST);
    const next = lateFocus<Element>({
      active: document.activeElement,
      body: document.body,
      box,
      field,
    });
    if (next === 'wait') return;
    observer.disconnect();
    if (next === 'take') field?.focus({ preventScroll: true });
  });
  observer.observe(box, { childList: true, subtree: true });
  return () => observer.disconnect();
}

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
        ref={focusLate}
        align={align}
        // Off the window's edges, where it is as wide as a phone.
        collisionPadding={8}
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
