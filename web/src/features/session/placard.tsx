import type { Item } from '@shared/types';
import type * as React from 'react';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ItemActions } from './item-actions';

/** The words under an exhibit: title, caption, the fine print, and Edit. */
export function Placard({
  item,
  fine,
  className,
}: {
  item: Item;
  fine: React.ReactNode;
  className?: string;
}) {
  return (
    <figcaption className={cn('flex items-start gap-2 pt-2.5', className)}>
      <div className="min-w-0 flex-1">
        <PlacardWords item={item} fine={fine} />
      </div>
      <ItemActions item={item} className="-mt-1 -mr-1" />
    </figcaption>
  );
}

export function PlacardWords({
  item,
  fine,
  title,
}: {
  item: Item;
  fine: React.ReactNode;
  /** Replaces the plain title, e.g. with a link. */
  title?: React.ReactNode;
}) {
  const now = useNow();
  const heading = title ?? item.title;
  return (
    <>
      {heading && <div className="break-words font-medium leading-5">{heading}</div>}
      {item.caption && (
        <p className="mt-0.5 max-w-[76ch] whitespace-pre-line break-words text-muted-foreground leading-5">
          {item.caption}
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs [&_a]:no-underline [&_a:hover]:underline">
        {fine}
        <time dateTime={new Date(item.createdAt).toISOString()}>{stamp(item.createdAt, now)}</time>
      </div>
    </>
  );
}
