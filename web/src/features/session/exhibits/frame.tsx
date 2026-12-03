import type { Item } from '@shared/types';
import type * as React from 'react';
import { KindIcon } from '@/components/kind-icon';
import { groupOf } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { ItemActions } from '../item-actions';
import { PlacardWords } from '../placard';

/** One exhibit's place in its section. */
export function ExhibitFigure({
  item,
  hidden,
  className,
  style,
  children,
}: {
  item: Item;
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
      // j and k focus exhibits; a ring shows which one Enter and e act on.
      tabIndex={-1}
      className={cn(
        'm-0 min-w-0 scroll-mt-28 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background xl:scroll-mt-20',
        className,
      )}
      style={style}
    >
      {children}
    </figure>
  );
}

/** The case an exhibit sits in: a solid card for pictures and words, black for video. */
export function Glass({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-black/[0.06] dark:ring-white/[0.08]',
        className,
      )}
    >
      {children}
    </div>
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
    <figcaption className="flex items-start gap-3 rounded-xl bg-card px-4 py-3 shadow-card ring-1 ring-black/[0.06] dark:ring-white/[0.08]">
      <KindIcon
        group={groupOf(item.kind)}
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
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
