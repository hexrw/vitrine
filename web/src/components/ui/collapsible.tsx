import { Slot } from '@radix-ui/react-slot';
import type * as React from 'react';
import { createContext, useContext, useId } from 'react';

/**
 * shadcn/ui Collapsible, same parts and props, written without
 * @radix-ui/react-collapsible (not installed). Controlled only. Closed content
 * stays mounted and hidden, so nothing inside it is re-created on reopening.
 */

interface CollapsibleState {
  open: boolean;
  setOpen: (open: boolean) => void;
  contentId: string;
}

const CollapsibleContext = createContext<CollapsibleState | null>(null);

function useCollapsible(): CollapsibleState {
  const state = useContext(CollapsibleContext);
  if (!state) throw new Error('Collapsible parts must sit inside <Collapsible>');
  return state;
}

function Collapsible({
  open,
  onOpenChange,
  children,
  ...props
}: React.ComponentProps<'div'> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const contentId = useId();
  return (
    <CollapsibleContext value={{ open, setOpen: onOpenChange, contentId }}>
      <div data-slot="collapsible" data-state={open ? 'open' : 'closed'} {...props}>
        {children}
      </div>
    </CollapsibleContext>
  );
}

function CollapsibleTrigger({
  asChild = false,
  onClick,
  ...props
}: React.ComponentProps<'button'> & { asChild?: boolean }) {
  const { open, setOpen, contentId } = useCollapsible();
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      data-slot="collapsible-trigger"
      data-state={open ? 'open' : 'closed'}
      aria-expanded={open}
      aria-controls={contentId}
      {...(asChild ? {} : { type: 'button' as const })}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented) setOpen(!open);
      }}
      {...props}
    />
  );
}

function CollapsibleContent(props: React.ComponentProps<'div'>) {
  const { open, contentId } = useCollapsible();
  return (
    <div
      data-slot="collapsible-content"
      data-state={open ? 'open' : 'closed'}
      id={contentId}
      hidden={!open}
      {...props}
    />
  );
}

export { Collapsible, CollapsibleContent, CollapsibleTrigger };
