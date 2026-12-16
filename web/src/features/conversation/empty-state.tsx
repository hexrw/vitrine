// A conversation with nothing in it yet: what to say, and what to start with (the Master page's
// suggestions).
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function EmptyState({
  text,
  children,
  className,
  ...rest
}: { text: string; children?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('grid gap-3', className)} {...rest}>
      <p className="text-muted-foreground text-sm">{text}</p>
      {children}
    </div>
  );
}
