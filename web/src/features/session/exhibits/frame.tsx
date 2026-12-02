import type { Item } from '@shared/types';
import type * as React from 'react';
import { KindIcon } from '@/components/kind-icon';
import { groupOf } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { ItemActions } from '../item-actions';
import { PlacardWords } from '../placard';

/** One exhibit's place in the grid. Wide ones take the whole row. */
export function ExhibitFigure({
  item,
  wide = false,
  hidden,
  className,
  style,
  children,
}: {
  item: Item;
  wide?: boolean;
  hidden: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <figure
      hidden={hidden}
      data-kind={item.kind}
      data-item={item.id}
      className={cn('exhibit m-0 min-w-0', wide && 'col-span-full', className)}
      style={style}
    >
      {children}
    </figure>
  );
}

/** The case an exhibit sits in: a dark stage for media, the case colour for words. */
export function Glass({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('overflow-hidden rounded-sm border bg-stage', className)}>{children}</div>
  );
}

/** Files and links: one line with an icon, the placard beside it. */
export function ExhibitRow({
  item,
  title,
  fine,
  extra,
}: {
  item: Item;
  title: React.ReactNode;
  fine: React.ReactNode;
  extra?: React.ReactNode;
}) {
  return (
    <figcaption className="flex items-start gap-3 rounded-sm border bg-card px-3.5 py-[11px]">
      <KindIcon
        group={groupOf(item.kind)}
        className="mt-0.5 size-[18px] shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <PlacardWords item={item} title={title} fine={fine} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
        {extra}
        <ItemActions item={item} />
      </div>
    </figcaption>
  );
}
