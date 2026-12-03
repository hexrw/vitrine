import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type * as React from 'react';
import { useEffect, useRef } from 'react';
import { useScrollMargin, useWidth } from '@/hooks/use-scroll-margin';
import { gridColumns } from '@/lib/app';
import { cn } from '@/lib/utils';

/** What a grid tells the keyboard: how to bring any item into view, and how many columns it has. */
export interface GridHandle {
  scrollTo: (index: number) => void;
  cols: number;
}

/**
 * Cards in rows of as many as fit, each `min` px wide (the whole width on a
 * phone), scrolled by the page; only the rows near the viewport are rendered. Rows may differ in
 * height and are measured once they render.
 */
export function VirtualGrid<T>({
  items,
  getKey,
  estimateRow,
  renderItem,
  min,
  gap,
  className,
  register,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  /** A first guess of a row's height, from its items. */
  estimateRow: (row: readonly T[]) => number;
  renderItem: (item: T) => React.ReactNode;
  min: number;
  gap: number;
  className?: string;
  register?: (handle: GridHandle | null) => void;
}) {
  // TanStack Virtual hands back a mutable instance; the compiler must not memoize around it.
  'use no memo';
  const ref = useRef<HTMLDivElement>(null);
  const scrollMargin = useScrollMargin(ref);
  const width = useWidth(ref);
  // On a phone (the window, not the grid, is narrow) the one column takes the whole width.
  const phone = window.innerWidth < 640;
  const cols = phone ? 1 : gridColumns(width, min, gap);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (index) => {
      const row = rows[index];
      return row ? estimateRow(row) : 100;
    },
    getItemKey: (index) => rows[index]?.map(getKey).join('|') ?? index,
    gap,
    overscan: 3,
    scrollMargin,
  });
  useEffect(() => {
    if (!register) return;
    register({
      cols,
      scrollTo: (index) => virtualizer.scrollToIndex(Math.floor(index / cols), { align: 'auto' }),
    });
    return () => register(null);
  }, [register, virtualizer, cols]);
  return (
    <div
      ref={ref}
      className={cn('relative', className)}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((row) => {
        const list = rows[row.index];
        if (!list) return null;
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 grid w-full items-start"
            style={{
              transform: `translateY(${row.start - scrollMargin}px)`,
              // Cards keep one width; on a phone the one column takes the whole width.
              gridTemplateColumns: phone ? 'minmax(0, 1fr)' : `repeat(${cols}, ${min}px)`,
              gap,
            }}
          >
            {list.map((item) => (
              <div key={getKey(item)} className="min-w-0">
                {renderItem(item)}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
