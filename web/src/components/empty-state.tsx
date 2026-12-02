import type * as React from 'react';
import { cn } from '@/lib/utils';

/** What happened, and what to do next. */
export function EmptyState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mt-8 max-w-[68ch] rounded-md border border-dashed px-6 py-7 text-muted-foreground sm:px-8',
        className,
      )}
    >
      <h2 className="mb-1 font-semibold text-[17px] text-foreground">{title}</h2>
      {children && <div className="grid gap-2">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** A command or phrase to type, set off from the sentence around it. */
export function Phrase({ children }: { children: React.ReactNode }) {
  return (
    <code className="box-decoration-clone rounded-sm border bg-card px-1.5 py-px font-mono text-[0.9em] text-foreground [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}
