import type { Item } from '@shared/types';
import type * as React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ItemActions } from './item-actions';

/** The words under an exhibit: title, caption, the fine print, and Edit. */
export function Placard({
  item,
  fine,
  compact = false,
  className,
}: {
  item: Item;
  fine: React.ReactNode;
  /** Under a tile: the title on one line, the caption on two at most. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <figcaption className={cn('flex items-start gap-2', compact ? 'pt-2' : 'pt-2.5', className)}>
      <div className="min-w-0 flex-1">
        <PlacardWords item={item} fine={fine} compact={compact} />
      </div>
      <ItemActions item={item} className="-mt-1 -mr-1" />
    </figcaption>
  );
}

export function PlacardWords({
  item,
  fine,
  title,
  compact = false,
}: {
  item: Item;
  fine: React.ReactNode;
  /** Replaces the plain title, e.g. with a link. */
  title?: React.ReactNode;
  compact?: boolean;
}) {
  const now = useNow();
  const heading = title ?? item.title;
  return (
    <>
      {heading &&
        (compact && item.title ? (
          // One line, however long (agents name shots after their files); the whole title on hover.
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="truncate font-medium leading-5">{heading}</div>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm break-words">{item.title}</TooltipContent>
          </Tooltip>
        ) : (
          <div className="break-words font-medium leading-5 [overflow-wrap:anywhere]">
            {heading}
          </div>
        ))}
      {item.caption && (
        <p
          className={cn(
            'mt-0.5 max-w-[76ch] whitespace-pre-line break-words text-muted-foreground leading-5',
            compact && 'line-clamp-2 text-[0.8125rem]',
          )}
        >
          {item.caption}
        </p>
      )}
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground [&_a]:no-underline [&_a:hover]:underline',
          compact ? 'mt-0.5 text-[0.6875rem]' : 'mt-1 text-xs',
        )}
      >
        {fine}
        <time dateTime={new Date(item.createdAt).toISOString()}>{stamp(item.createdAt, now)}</time>
      </div>
    </>
  );
}
