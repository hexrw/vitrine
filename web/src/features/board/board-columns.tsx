// The columns layout, loaded when it is chosen: the board's default is the sections stacked
// top to bottom (board-flow.tsx).
import type { Density, SessionStatus } from '@shared/types';
import { Pin } from 'lucide-react';
import { type CSSProperties, type ReactNode, useRef } from 'react';
import { COLUMN_HEADING, ColumnRail, columnsGrid, FoldColumn } from '@/components/column-parts';
import { StatusDot } from '@/components/status-dot';
import { useRootScale } from '@/hooks/use-root-scale';
import { useWidth } from '@/hooks/use-scroll-margin';
import { CARD_SIZE } from '@/lib/app';
import {
  type BoardEntry,
  byStatus,
  countLabel,
  STATUS_LABEL,
  STATUSES,
  sessionCount,
  splitPinned,
} from '@/lib/board';
import { columnModes, columnsFit, columnTemplate } from '@/lib/columns';
import { cn } from '@/lib/utils';

/**
 * One column per status, what waits on you first, the pinned cards above them. Open columns
 * share the width evenly and their cards fill it; Idle and Ended fold to narrow rails with
 * their counts until opened, and a column with nothing in it is left out. When the open
 * columns would be narrower than a card, the columns stack instead, so the page never
 * scrolls sideways.
 */
export function BoardColumns({
  entries,
  density,
  opened,
  onOpenedChange,
  grid,
}: {
  entries: readonly BoardEntry[];
  density: Density;
  opened: readonly SessionStatus[];
  onOpenedChange: (opened: SessionStatus[]) => void;
  /** A lane's cards (the board's own card grid, handed in so this chunk stays small). */
  grid: (lane: string, entries: readonly BoardEntry[]) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const { pinned, rest } = splitPinned(entries);
  const columns = byStatus(rest);
  const modes = columnModes(columns, opened);
  // Side by side once measured and wide enough; stacked on a phone and while measuring.
  const scale = useRootScale();
  const side = width > 0 && columnsFit(modes, width, CARD_SIZE[density].min * scale);
  const setOpen = (status: SessionStatus, open: boolean) =>
    onOpenedChange(open ? [...new Set([...opened, status])] : opened.filter((s) => s !== status));

  return (
    <div ref={ref}>
      {pinned.length > 0 && (
        <section aria-labelledby="column-pinned" data-lane="pinned" className="mb-7">
          <h2 id="column-pinned" className={COLUMN_HEADING}>
            <Pin aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Pinned
            <span className="font-normal text-muted-foreground">{countLabel(pinned)}</span>
          </h2>
          {grid('pinned', pinned)}
        </section>
      )}
      <div
        className={columnsGrid(side)}
        style={{ '--columns': columnTemplate(modes) } as CSSProperties}
      >
        {STATUSES.map((status) => {
          const list = columns[status];
          const mode = modes[status];
          const headingId = `column-${status}`;
          const quiet = status === 'idle' || status === 'ended';
          // A column with nothing in it is left out.
          if (mode === 'empty') return null;
          if (mode === 'rail') {
            return (
              <ColumnRail
                key={status}
                id={status}
                name={STATUS_LABEL[status]}
                count={sessionCount(list)}
                label={`Show ${STATUS_LABEL[status]}, ${countLabel(list)}`}
                mark={<StatusDot status={status} />}
                side={side}
                onOpen={() => setOpen(status, true)}
              />
            );
          }
          return (
            <section
              key={status}
              aria-labelledby={headingId}
              data-lane={status}
              className="min-w-0"
            >
              <h2
                id={headingId}
                className={cn(COLUMN_HEADING, status === 'waiting' && 'text-waiting-ink')}
              >
                <StatusDot status={status} />
                {STATUS_LABEL[status]}
                <span className="font-normal text-muted-foreground">{countLabel(list)}</span>
                {quiet && (
                  <FoldColumn
                    id={status}
                    label={`Fold ${STATUS_LABEL[status]} to a rail`}
                    title="Fold to a rail"
                    side={side}
                    onFold={() => setOpen(status, false)}
                  />
                )}
              </h2>
              {grid(status, list)}
            </section>
          );
        })}
      </div>
    </div>
  );
}
