import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type * as React from 'react';
import { useEffect, useRef } from 'react';
import { useScrollMargin, useWidth } from '@/hooks/use-scroll-margin';
import { cn } from '@/lib/utils';

/**
 * A vertical list that only renders what is near the viewport, scrolled by the
 * page itself. Rows may differ in height; each is measured once it renders.
 */
export function VirtualStack<T>({
  items,
  getKey,
  estimateSize,
  renderItem,
  gap = 10,
  overscan = 4,
  className,
  register,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  /** A first guess of a row's height, given the list's width. */
  estimateSize: (item: T, width: number) => number;
  renderItem: (item: T) => React.ReactNode;
  gap?: number;
  overscan?: number;
  className?: string;
  /** Receives a way to scroll any row into view, rendered or not (keyboard movement uses it). */
  register?: (scrollToIndex: ((index: number) => void) | null) => void;
}) {
  // TanStack Virtual hands back a mutable instance; the compiler must not memoize around it.
  'use no memo';
  const ref = useRef<HTMLDivElement>(null);
  const scrollMargin = useScrollMargin(ref);
  const width = useWidth(ref);
  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: (index) => {
      const item = items[index];
      return item === undefined ? 100 : estimateSize(item, width || 300);
    },
    getItemKey: (index) => {
      const item = items[index];
      return item === undefined ? index : getKey(item);
    },
    gap,
    overscan,
    scrollMargin,
  });
  useEffect(() => {
    if (!register) return;
    register((index) => virtualizer.scrollToIndex(index, { align: 'auto' }));
    return () => register(null);
  }, [register, virtualizer]);
  return (
    <div
      ref={ref}
      className={cn('relative', className)}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((row) => {
        const item = items[row.index];
        if (item === undefined) return null;
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${row.start - scrollMargin}px)` }}
          >
            {renderItem(item)}
          </div>
        );
      })}
    </div>
  );
}
