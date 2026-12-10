import type { LucideIcon } from 'lucide-react';
import type * as React from 'react';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { cn } from '@/lib/utils';

/** What happened and what to do next, in the place of the block it stands for (the stock Empty). */
export function EmptyState({
  title,
  icon: Icon,
  children,
  action,
  className,
  page = false,
}: {
  title: string;
  /** The page's own heading (a page that is only this message, such as "not found"). */
  page?: boolean;
  icon?: LucideIcon;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Empty className={cn('mt-6 border bg-card/40 md:p-10', className)}>
      <EmptyHeader className="max-w-md">
        {Icon && (
          <EmptyMedia variant="icon" className="rounded-2xl bg-fill text-muted-foreground">
            <Icon aria-hidden="true" />
          </EmptyMedia>
        )}
        <EmptyTitle className="font-semibold text-[1.0625rem] text-foreground">
          {page ? (
            <h1 tabIndex={-1} className="outline-none">
              {title}
            </h1>
          ) : (
            title
          )}
        </EmptyTitle>
        {children && (
          <EmptyDescription className="grid gap-1.5 text-muted-foreground">
            {children}
          </EmptyDescription>
        )}
      </EmptyHeader>
      {action && (
        <EmptyContent className="flex-row flex-wrap justify-center">{action}</EmptyContent>
      )}
    </Empty>
  );
}

/** A command or phrase to type, set off from the sentence around it. */
export function Phrase({ children }: { children: React.ReactNode }) {
  return (
    <code className="box-decoration-clone rounded-sm bg-muted px-1.5 py-px font-mono text-[0.9em] text-foreground [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}
