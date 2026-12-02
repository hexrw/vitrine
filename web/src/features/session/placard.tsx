import type { Item } from '@shared/types';
import type * as React from 'react';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { ItemActions } from './item-actions';

/** The words under an exhibit: title, caption, and the fine print with Edit and Remove. */
export function Placard({ item, fine }: { item: Item; fine: React.ReactNode }) {
  return (
    <figcaption className="px-0.5 pt-2.5">
      <PlacardWords
        item={item}
        fine={fine}
        actions={<ItemActions item={item} className="-my-1 ml-auto" />}
      />
    </figcaption>
  );
}

export function PlacardWords({
  item,
  fine,
  title,
  actions,
}: {
  item: Item;
  fine: React.ReactNode;
  /** Replaces the plain title, e.g. with a link. */
  title?: React.ReactNode;
  /** Sits at the end of the fine print. */
  actions?: React.ReactNode;
}) {
  const now = useNow();
  const heading = title ?? item.title;
  return (
    <>
      {heading && <div className="break-words font-semibold">{heading}</div>}
      {item.caption && (
        <p className="max-w-[76ch] whitespace-pre-line break-words text-muted-foreground">
          {item.caption}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-sm [&_a]:text-inherit">
        {fine}
        <time dateTime={new Date(item.createdAt).toISOString()}>{stamp(item.createdAt, now)}</time>
        {actions}
      </div>
    </>
  );
}
