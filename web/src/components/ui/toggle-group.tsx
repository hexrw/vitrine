import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import type * as React from 'react';
import { cn } from '@/lib/utils';

/** A segmented control: one choice of a few, always one chosen. */
function ToggleGroup({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn(
        'inline-flex h-8 shrink-0 overflow-hidden rounded-md border border-input bg-card',
        className,
      )}
      {...props}
    />
  );
}

function ToggleGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        'inline-flex items-center gap-1.5 px-3 text-base text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground [&_svg]:size-4 [&+&]:border-l [&+&]:border-input',
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
