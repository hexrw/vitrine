import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { pageVirtualizer } from '@/hooks/page-scroll';
import { useScrollMargin } from '@/hooks/use-scroll-margin';
import { cn } from '@/lib/utils';

/** What a grid tells the keyboard: how to bring any item into view, and how many columns it has. */
export interface GridHandle {
  scrollTo: (index: number) => void;
  cols: number;
}

/**
 * Items in rows of `cols` that fill the width, scrolled by the page; only the rows near the
 * viewport are rendered. Every row's height is known up front (`rowHeight`), so nothing is
 * measured while scrolling. Items are the grid's direct children, keyed by item, so an item
 * that moves to another row is moved, not made again.
 */
export function VirtualGrid<T>({
  items,
  cols,
  getKey,
  rowHeight,
  renderItem,
  gap,
  className,
  register,
}: {
  items: readonly T[];
  cols: number;
  getKey: (item: T) => string;
  /** The height of a row, by its index. */
  rowHeight: (row: number) => number;
  /** An item, given its row's index (rows decide how tall their items are). */
  renderItem: (item: T, row: number) => React.ReactNode;
  gap: number;
  className?: string;
  register?: (handle: GridHandle | null) => void;
}) {
  // TanStack Virtual hands back a mutable instance; the compiler must not memoize around it.
  'use no memo';
  const ref = useRef<HTMLDivElement>(null);
  const scrollMargin = useScrollMargin(ref);
  const per = Math.max(1, cols);
  // A grid scrolled far out of view renders nothing (the virtualizer would keep its last or
  // first rows); it keeps its height, so nothing moves.
  const [near, setNear] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting ?? true), {
      rootMargin: '50% 0px',
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const virtualizer = useWindowVirtualizer({
    ...pageVirtualizer(),
    count: Math.ceil(items.length / per),
    estimateSize: rowHeight,
    // A new function each render makes the virtualizer read the rows' heights again: a row
    // turns tall or short when its cards change, with the same count of rows.
    getItemKey: (index) => index,
    gap,
    overscan: 2,
    scrollMargin,
  });
  useEffect(() => {
    if (!register) return;
    register({
      cols: per,
      scrollTo: (index) => virtualizer.scrollToIndex(Math.floor(index / per), { align: 'auto' }),
    });
    return () => register(null);
  }, [register, virtualizer, per]);
  const width = `calc((100% - ${(per - 1) * gap}px) / ${per})`;
  return (
    <div
      ref={ref}
      className={cn('relative', className)}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {(near ? virtualizer.getVirtualItems() : []).flatMap((row) =>
        items.slice(row.index * per, row.index * per + per).map((item, col) => (
          <div
            key={getKey(item)}
            className="absolute top-0 left-0 min-w-0"
            style={{
              width,
              height: row.size,
              transform: `translate(calc(${col} * (100% + ${gap}px)), ${row.start - scrollMargin}px)`,
            }}
          >
            {renderItem(item, row.index)}
          </div>
        )),
      )}
    </div>
  );
}
