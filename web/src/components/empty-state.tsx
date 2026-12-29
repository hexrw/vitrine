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
import { useOwnHeading } from './title-slot';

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
  useOwnHeading(page);
  return (
    <Empty className={cn('mt-6 border-0 bg-transparent md:p-10', className)}>
      <EmptyHeader className="max-w-md">
        {Icon && (
          <EmptyMedia variant="icon" className="bg-fill text-muted-foreground">
            <Icon aria-hidden="true" />
          </EmptyMedia>
        )}
        <EmptyTitle className="font-semibold text-foreground text-sm">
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

/**
 * The place of a list with nothing in it, one shape on every page: an icon or none, one line, at
 * most one action (the page's own create or clear). It stands where the first line would; `bare` in
 * a narrow column, where the action wraps under it.
 */
export function EmptyLine({
  icon: Icon,
  children,
  action,
  bare = false,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  icon?: LucideIcon;
  children: React.ReactNode;
  action?: React.ReactNode;
  bare?: boolean;
}) {
  return (
    <div
      {...props}
      data-empty-line=""
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 text-sm',
        bare ? 'px-3 py-3' : 'min-h-(--row-two-h) px-1 py-2',
        className,
      )}
    >
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
      <p className="min-w-0 flex-[1_1_10rem] text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

/** A command or phrase to type, set off from the sentence around it. */
export function Phrase({ children }: { children: React.ReactNode }) {
  return (
    <code className="box-decoration-clone rounded-sm bg-muted px-1.5 py-px font-mono text-xs text-foreground [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}
