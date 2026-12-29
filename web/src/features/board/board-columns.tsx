// The columns layout, loaded when it is chosen: the board's default is the sections stacked
// top to bottom (board-flow.tsx).
import type { Density, SessionStatus } from '@shared/types';
import { ChevronDown, Pin } from 'lucide-react';
import { type CSSProperties, type ReactNode, useRef } from 'react';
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

/** Over a column's cards: quiet, as a group's heading in the Sessions list. */
const HEADING =
  'mb-2 flex h-7 items-center gap-2 px-1 font-semibold text-muted-foreground text-xs phone:text-sm';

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
          <h2 id="column-pinned" className={HEADING}>
            <Pin aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Pinned
            <span className="font-normal text-muted-foreground">{countLabel(pinned)}</span>
          </h2>
          {grid('pinned', pinned)}
        </section>
      )}
      <div
        className={cn(
          'grid items-start gap-x-5 gap-y-4',
          side && '[grid-template-columns:var(--columns)]',
        )}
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
            const label = `${STATUS_LABEL[status]}, ${countLabel(list)}`;
            const rail = (
              <button
                type="button"
                aria-expanded={false}
                aria-label={`Show ${label}`}
                title={`Show ${label}`}
                data-section-head={status}
                onClick={() => setOpen(status, true)}
                className={cn(
                  'flex w-full items-center gap-2 card card-press px-3 py-2.5 text-left font-semibold text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  side && 'min-h-48 flex-col px-0 py-3',
                )}
              >
                <StatusDot status={status} />
                <span className={cn('fact font-normal', side && 'order-first')}>
                  {sessionCount(list)}
                </span>
                <span className={cn(side && '[writing-mode:vertical-rl]')}>
                  {STATUS_LABEL[status]}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-4 text-muted-foreground',
                    side ? 'mt-auto rotate-90' : 'ml-auto -rotate-90',
                  )}
                />
              </button>
            );
            return (
              <section
                key={status}
                aria-label={STATUS_LABEL[status]}
                data-rail={status}
                className={cn('min-w-0', side && 'sticky top-[calc(var(--bar-h)+0.5rem)]')}
              >
                {rail}
              </section>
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
                className={cn(HEADING, status === 'waiting' && 'text-waiting-ink')}
              >
                <StatusDot status={status} />
                {STATUS_LABEL[status]}
                <span className="font-normal text-muted-foreground">{countLabel(list)}</span>
                {quiet && (
                  <button
                    type="button"
                    aria-label={`Fold ${STATUS_LABEL[status]} to a rail`}
                    title="Fold to a rail"
                    data-touch=""
                    data-section-head={status}
                    onClick={() => setOpen(status, false)}
                    className="ml-auto grid size-7 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronDown
                      aria-hidden="true"
                      className={cn('size-4', side ? '-rotate-90' : 'rotate-180')}
                    />
                  </button>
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
