import type * as React from 'react';
import { cn } from '@/lib/utils';

// shadcn/ui (new-york). A flat block at the size of what is loading; it pulses only when motion is welcome.
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('rounded-md bg-accent motion-safe:animate-pulse', className)}
      {...props}
    />
  );
}

export { Skeleton };
