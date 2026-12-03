import type { Density, SessionStatus } from '@shared/types';
import { ChevronDown } from 'lucide-react';
import { type CSSProperties, lazy, Suspense, useEffect, useRef } from 'react';
import { StatusDot } from '@/components/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { GridHandle } from '@/components/virtual-grid';
import { CARD_SIZE } from '@/lib/app';
import {
  type BoardEntry,
  byStatus,
  columnModes,
  columnTemplate,
  STATUS_LABEL,
  STATUSES,
} from '@/lib/board';
import { cn } from '@/lib/utils';
import { cardHeight, EntryCard } from './entry-card';

const keyOf = (entry: BoardEntry) => entry.key;

/** Ways to bring a lane's card into view, by lane: a status, "pinned" or "list". */
export type Reveal = Map<string, GridHandle>;

const register = (reveal: Reveal, lane: string) => (handle: GridHandle | null) => {
  if (handle) reveal.set(lane, handle);
  else reveal.delete(lane);
};

// Long lists are virtualized; the virtualizer loads when one is shown (and on idle after the
// board's first paint), since the open columns usually hold a handful of cards.
const loadVirtualGrid = () => import('@/components/virtual-grid');
// A lazy component cannot be generic: the grid is instantiated for board entries here.
const VirtualGrid = lazy(() =>
  loadVirtualGrid().then((m) => ({ default: m.VirtualGrid<BoardEntry> })),
);
export const preloadVirtualGrid = () => void loadVirtualGrid();

/** Up to this many cards, a column is a plain grid; past it, only the rows in view render. */
const PLAIN_MAX = 40;

type GridProps = {
  lane: string;
  entries: readonly BoardEntry[];
  now: number;
  density: Density;
  reveal: Reveal;
  onPin: (entry: BoardEntry) => void;
};

/** Cards in rows of as many as fit, all rendered: for the short columns. */
function PlainGrid({ lane, entries, now, density, reveal, onPin }: GridProps) {
  const ref = useRef<HTMLDivElement>(null);
  const size = CARD_SIZE[density];
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    reveal.set(lane, {
      // Read when a key is pressed, so a resize is taken into account.
      get cols() {
        return getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
      },
      scrollTo: (index) => el.children[index]?.scrollIntoView({ block: 'nearest' }),
    });
    return () => {
      reveal.delete(lane);
    };
  }, [reveal, lane]);
  return (
    // Every card one width (one column of them on a phone), so the board's cards are all one size.
    <div
      ref={ref}
      className="grid grid-cols-[repeat(auto-fill,var(--card-w))] items-start max-sm:grid-cols-1"
      style={{ '--card-w': `${size.min}px`, gap: size.gap } as CSSProperties}
    >
      {entries.map((entry) => (
        <div key={entry.key} className="min-w-0">
          <EntryCard entry={entry} now={now} density={density} onPin={onPin} />
        </div>
      ))}
    </div>
  );
}

function CardGrid(props: GridProps) {
  const { lane, entries, now, density, reveal, onPin } = props;
  if (entries.length <= PLAIN_MAX) return <PlainGrid {...props} />;
  const size = CARD_SIZE[density];
  return (
    <Suspense fallback={<PlainGrid {...props} entries={entries.slice(0, PLAIN_MAX)} />}>
      <VirtualGrid
        items={entries}
        getKey={keyOf}
        min={size.min}
        gap={size.gap}
        estimateRow={(row) => Math.max(...row.map((e) => cardHeight(e, density)))}
        renderItem={(entry) => (
          <EntryCard entry={entry} now={now} density={density} onPin={onPin} />
        )}
        register={register(reveal, lane)}
      />
    </Suspense>
  );
}

/** The pinned cards, above the columns, whatever their status. */
export function PinnedGroup({
  entries,
  now,
  density,
  reveal,
  onPin,
}: {
  entries: readonly BoardEntry[];
  now: number;
  density: Density;
  reveal: Reveal;
  onPin: (entry: BoardEntry) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="column-pinned" data-lane="pinned" className="mb-7">
      <h2 id="column-pinned" className="mb-3 flex h-6 items-center gap-2 font-semibold text-sm">
        Pinned
        <span className="font-normal text-muted-foreground">{entries.length}</span>
      </h2>
      <CardGrid
        lane="pinned"
        entries={entries}
        now={now}
        density={density}
        reveal={reveal}
        onPin={onPin}
      />
    </section>
  );
}

const EMPTY: Record<SessionStatus, string> = {
  waiting: 'Nothing waits on you.',
  busy: 'No session is working.',
  idle: 'No idle session.',
  ended: 'No ended session.',
};

/**
 * One column per status, what waits on you first. Waiting and Working are open
 * and share the width by how many cards they hold; Idle and Ended fold to
 * narrow rails with their counts until opened, and an empty column is a rail.
 * Long columns render only the rows in view.
 */
export function BoardColumns({
  entries,
  now,
  density,
  reveal,
  opened,
  onOpenedChange,
  onPin,
}: {
  entries: BoardEntry[];
  now: number;
  density: Density;
  reveal: Reveal;
  opened: readonly SessionStatus[];
  onOpenedChange: (opened: SessionStatus[]) => void;
  onPin: (entry: BoardEntry) => void;
}) {
  const columns = byStatus(entries);
  const modes = columnModes(columns, opened);
  const counts = {
    waiting: columns.waiting.length,
    busy: columns.busy.length,
    idle: columns.idle.length,
    ended: columns.ended.length,
  };
  const setOpen = (status: SessionStatus, open: boolean) =>
    onOpenedChange(open ? [...new Set([...opened, status])] : opened.filter((s) => s !== status));

  return (
    <div
      className="grid items-start gap-x-5 gap-y-4 lg:[grid-template-columns:var(--columns)]"
      style={
        {
          '--columns': columnTemplate(modes, counts, `${CARD_SIZE[density].min}px`),
        } as CSSProperties
      }
    >
      {STATUSES.map((status) => {
        const list = columns[status];
        const mode = modes[status];
        const headingId = `column-${status}`;
        const quiet = status === 'idle' || status === 'ended';
        if (mode !== 'open') {
          const label = `${STATUS_LABEL[status]}, ${list.length} ${list.length === 1 ? 'session' : 'sessions'}`;
          const rail = (
            <button
              type="button"
              disabled={mode === 'empty'}
              aria-expanded={false}
              aria-label={mode === 'empty' ? `${STATUS_LABEL[status]}: none` : `Show ${label}`}
              onClick={() => setOpen(status, true)}
              className={cn(
                'press flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left font-semibold text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                'lg:min-h-48 lg:flex-col lg:px-0 lg:py-3',
                mode === 'rail'
                  ? 'bg-fill hover:bg-accent'
                  : 'cursor-default bg-transparent text-muted-foreground ring-1 ring-border ring-inset',
              )}
            >
              <StatusDot status={status} />
              <span className="font-normal text-muted-foreground tabular-nums lg:order-first">
                {list.length}
              </span>
              <span className="lg:[writing-mode:vertical-rl]">{STATUS_LABEL[status]}</span>
              {mode === 'rail' && (
                <ChevronDown
                  aria-hidden="true"
                  className="ml-auto size-4 text-muted-foreground lg:mt-auto lg:ml-0 lg:rotate-90"
                />
              )}
            </button>
          );
          return (
            <section
              key={status}
              aria-label={STATUS_LABEL[status]}
              data-rail={status}
              className="min-w-0 lg:sticky lg:top-16"
            >
              {mode === 'rail' ? (
                <Tooltip>
                  <TooltipTrigger asChild>{rail}</TooltipTrigger>
                  <TooltipContent side="left">Show {label}</TooltipContent>
                </Tooltip>
              ) : (
                rail
              )}
            </section>
          );
        }
        return (
          <section key={status} aria-labelledby={headingId} data-lane={status} className="min-w-0">
            <h2 id={headingId} className="mb-3 flex h-7 items-center gap-2 font-semibold text-sm">
              <StatusDot status={status} />
              {STATUS_LABEL[status]}
              <span className="font-normal text-muted-foreground">{list.length}</span>
              {quiet && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Fold ${STATUS_LABEL[status]} to a rail`}
                      onClick={() => setOpen(status, false)}
                      className="press ml-auto grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <ChevronDown
                        aria-hidden="true"
                        className="size-4 max-lg:rotate-180 lg:-rotate-90"
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Fold to a rail</TooltipContent>
                </Tooltip>
              )}
            </h2>
            {list.length === 0 ? (
              <p className="rounded-2xl border border-dashed px-3 py-2.5 text-muted-foreground">
                {EMPTY[status]}
              </p>
            ) : (
              <CardGrid
                lane={status}
                entries={list}
                now={now}
                density={density}
                reveal={reveal}
                onPin={onPin}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
