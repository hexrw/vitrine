// A popover whose code loads when it is first wanted. Its trigger renders at once and stays the
// same element throughout; the popover (Radix, anchored to the trigger) loads as the pointer or
// focus comes to it, so the board's first load leaves the popover code out.
import { lazy, type ReactNode, type RefObject, Suspense, useRef, useState } from 'react';

type BodyModule = typeof import('./lazy-popover-body');

/** The popover's module once loaded: from then on it renders without waiting. */
let loaded: BodyModule | null = null;

const loadBody = () =>
  import('./lazy-popover-body').then((m) => {
    loaded = m;
    return m;
  });
const Body = lazy(loadBody);

export interface LazyTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  'aria-expanded': boolean;
  'aria-haspopup': 'dialog';
  'data-state': 'open' | 'closed';
  onClick: () => void;
  onPointerEnter: () => void;
  onFocus: () => void;
}

export function LazyPopover({
  open,
  onOpenChange,
  trigger,
  align = 'center',
  className,
  onWarm,
  modal,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opens it, given the props that make it the popover's trigger. */
  trigger: (props: LazyTriggerProps) => ReactNode;
  align?: 'start' | 'center' | 'end';
  className?: string;
  /** Also called as the pointer or focus comes, to load what the popover shows. */
  onWarm?: () => void;
  /** Inside a sheet or a dialog, whose scroll lock would keep the popover's list from scrolling. */
  modal?: boolean;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement | null>(null);
  // Once opened, the popover stays mounted, so it closes the way the stock one does. Opened
  // once its code is here (the pointer or focus fetched it), it renders at once.
  const [mode, setMode] = useState<'direct' | 'lazy' | null>(null);
  if (open && mode === null) setMode(loaded ? 'direct' : 'lazy');
  const Direct = mode === 'direct' ? loaded?.default : undefined;
  const warm = () => {
    void loadBody();
    onWarm?.();
  };
  return (
    <>
      {trigger({
        ref: anchor,
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        'data-state': open ? 'open' : 'closed',
        onClick: () => {
          warm();
          onOpenChange(!open);
        },
        onPointerEnter: warm,
        onFocus: warm,
      })}
      {Direct ? (
        <Direct
          modal={modal}
          open={open}
          anchor={anchor}
          onOpenChange={onOpenChange}
          align={align}
          className={className}
        >
          {children}
        </Direct>
      ) : (
        mode === 'lazy' && (
          <Suspense fallback={null}>
            <Body
              modal={modal}
              open={open}
              anchor={anchor}
              onOpenChange={onOpenChange}
              align={align}
              className={className}
            >
              {children}
            </Body>
          </Suspense>
        )
      )}
    </>
  );
}
