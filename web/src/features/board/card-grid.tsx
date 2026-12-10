import type { Density } from '@shared/types';
import { lazy, Suspense, useEffect, useRef } from 'react';
import type { GridHandle } from '@/components/virtual-grid';
import { useRootScale } from '@/hooks/use-root-scale';
import { useWidth } from '@/hooks/use-scroll-margin';
import { CARD_SIZE, cardHeight, gridColumns } from '@/lib/app';
import { type BoardEntry, cardRows } from '@/lib/board';
import { EntryCard } from './entry-card';

/** Ways to bring a lane's card into view, by lane: a section or status, "pinned" or "list". */
export type Reveal = Map<string, GridHandle>;

const keyOf = (entry: BoardEntry) => entry.key;

// Long grids are virtualized; the virtualizer loads when one is shown (and on idle after the
// board's first paint), since the open sections usually hold a handful of cards.
const loadVirtualGrid = () => import('@/components/virtual-grid');
// A lazy component cannot be generic: the grid is instantiated for board entries here.
const VirtualGrid = lazy(() =>
  loadVirtualGrid().then((m) => ({ default: m.VirtualGrid<BoardEntry> })),
);
export const preloadVirtualGrid = () => void loadVirtualGrid();

/** Up to this many cards, a grid renders them all; past it, only the rows in view. */
const PLAIN_MAX = 40;

/**
 * A lane's cards in rows that fill its width: as many columns as cards of the density's
 * smallest width fit, every card as wide as the others and as tall as the rest of its row
 * (tall where a card in the row has pictures, short where one has words, bare otherwise).
 * The keyboard learns the column count and how to reach a card through `reveal`.
 */
export function CardGrid({
  lane,
  entries,
  now,
  density,
  reveal,
  onPin,
}: {
  lane: string;
  entries: readonly BoardEntry[];
  now: number;
  density: Density;
  reveal: Reveal;
  onPin: (entry: BoardEntry) => void;
}) {
  // It passes its cards through; each card memoizes itself.
  'use no memo';
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const size = CARD_SIZE[density];
  // Cards are sized in rem (entry-card.tsx): their px grow with Text size.
  const scale = useRootScale();
  const cols = gridColumns(width, size.min * scale, size.gap);
  const rows = cardRows(entries, cols, density);
  const virtual = entries.length > PLAIN_MAX;

  // The plain grid's handle; a virtual grid registers its own.
  useEffect(() => {
    const el = ref.current;
    if (!el || virtual) return;
    reveal.set(lane, {
      cols,
      scrollTo: (index) =>
        el.querySelectorAll('[data-card]')[index]?.scrollIntoView({ block: 'nearest' }),
    });
    return () => {
      reveal.delete(lane);
    };
  }, [reveal, lane, cols, virtual]);

  const register = (handle: GridHandle | null) => {
    if (handle) reveal.set(lane, handle);
    else reveal.delete(lane);
  };

  const plain = (list: readonly BoardEntry[]) => (
    <div
      className="grid"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: size.gap }}
    >
      {list.map((entry, i) => (
        <div key={entry.key} data-card className="min-w-0">
          <EntryCard
            entry={entry}
            now={now}
            density={density}
            row={rows[Math.floor(i / cols)]?.size ?? 'bare'}
            onPin={onPin}
          />
        </div>
      ))}
    </div>
  );

  return (
    <div ref={ref}>
      {!virtual ? (
        plain(entries)
      ) : (
        <Suspense fallback={plain(entries.slice(0, PLAIN_MAX))}>
          <VirtualGrid
            items={entries}
            cols={cols}
            getKey={keyOf}
            gap={size.gap}
            rowHeight={(row) => cardHeight(density, rows[row]?.size ?? 'bare') * scale}
            renderItem={(entry, row) => (
              <EntryCard
                entry={entry}
                now={now}
                density={density}
                row={rows[row]?.size ?? 'bare'}
                onPin={onPin}
              />
            )}
            register={register}
          />
        </Suspense>
      )}
    </div>
  );
}
