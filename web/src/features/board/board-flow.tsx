import type { Density } from '@shared/types';
import { ChevronDown, Pin } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { StatusDot } from '@/components/status-dot';
import { useRootScale } from '@/hooks/use-root-scale';
import { useScrollMargin, useWidth } from '@/hooks/use-scroll-margin';
import { CARD_SIZE, gridColumns } from '@/lib/app';
import {
  type BoardEntry,
  countLabel,
  SECTION_LABEL,
  type SectionId,
  type SectionView,
} from '@/lib/board';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CardGrid, type Reveal } from './card-grid';
import { entryTitle } from './entry-title';

/** Where an open section's heading sticks: just under the app's floating bar. */
const STICK = 60;

const nameOf = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

function Mark({ id }: { id: SectionId }) {
  'use no memo';
  if (id === 'pinned') return <Pin aria-hidden="true" className="size-3.5 text-muted-foreground" />;
  return <StatusDot status={id} />;
}

/**
 * The board's first screen: the window's height below where the sections start (on the page,
 * whatever the scroll) and the grid's columns, kept current as the window changes. Both are
 * read before paint, so the sections lay out once.
 */
export function useFirstScreen(density: Density): {
  ref: RefObject<HTMLDivElement | null>;
  room: number;
  cols: number;
} {
  const ref = useRef<HTMLDivElement>(null);
  const top = useScrollMargin(ref);
  const width = useWidth(ref);
  const [height, setHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    // Drawn before the browser paints the new size.
    const resize = () => flushSync(() => setHeight(window.innerHeight));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const size = CARD_SIZE[density];
  // Card sizes are px at the usual root size; the room is measured in those units too.
  const scale = useRootScale();
  return {
    ref,
    room: (height - top) / scale,
    cols: gridColumns(width, size.min * scale, size.gap),
  };
}

/** Whether an element has scrolled up under the sticky line, so its heading floats. */
function useStuck(open: boolean) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !open) {
      setStuck(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setStuck(!entry.isIntersecting && entry.boundingClientRect.top < STICK);
      },
      { rootMargin: `-${STICK}px 0px 0px 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);
  return { sentinel, stuck };
}

/**
 * A section's heading. Open or partly open, it is the section's name and count, sticking under
 * the app's bar while the cards scroll by (glass only while it floats over them); it closes the
 * section. Closed, it is one line with the count, the newest names in it and when it was last
 * active; the whole line opens it in place. The same button either way, so the focus stays on
 * it.
 */
function SectionHeading({
  section,
  now,
  onToggle,
}: {
  section: SectionView;
  now: number;
  onToggle: (id: SectionId) => void;
}) {
  'use no memo';
  const { id, entries, collapsible } = section;
  const open = section.view !== 'closed';
  const { sentinel, stuck } = useStuck(open);
  const label = SECTION_LABEL[id];
  const names = open ? [] : entries.slice(0, 4).map(nameOf);
  const rest = entries.length - names.length;
  const newest = entries.reduce((max, e) => Math.max(max, e.lastActive), 0);
  const ring = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';
  const inner = (
    <>
      {collapsible && (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
            !open && '-rotate-90',
          )}
        />
      )}
      <Mark id={id} />
      <span className="shrink-0">{label}</span>
      <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
        {countLabel(entries)}
      </span>
      {!open && (
        <>
          <span className="ml-2 min-w-0 flex-1 truncate font-normal text-muted-foreground max-sm:hidden">
            {names.join(', ')}
            {rest > 0 && ` and ${rest} more`}
          </span>
          {newest > 0 && (
            <span className="ml-auto shrink-0 font-normal text-muted-foreground text-xs">
              {ago(newest, now)}
            </span>
          )}
        </>
      )}
    </>
  );
  // Open: the heading as a quiet pill (glass while it floats). Closed: a folded stack of cards,
  // on the cards' own surface, so it reads as cards to open rather than as a filter.
  const shape = open
    ? cn(
        'press flex h-8 w-fit items-center gap-2 rounded-full px-3 font-semibold text-sm transition-[background-color,box-shadow] duration-200',
        collapsible && 'hover:bg-accent',
        stuck && 'glass',
      )
    : 'flex h-11 w-full min-w-0 items-center gap-2 rounded-2xl border border-black/[0.06] bg-card px-3.5 text-left font-semibold text-sm transition-shadow hover:shadow-lift dark:border-white/[0.08]';
  return (
    <>
      <div ref={sentinel} aria-hidden="true" className="h-0" />
      <h2
        id={`section-${id}`}
        className={cn(open && 'sticky z-20 -ml-3 mb-2 w-fit')}
        style={open ? { top: STICK } : undefined}
      >
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? `cards-${id}` : undefined}
            data-section-head={id}
            onClick={() => onToggle(id)}
            className={cn(shape, ring)}
          >
            {inner}
          </button>
        ) : (
          <span data-section-head={id} tabIndex={-1} className={cn(shape, ring)}>
            {inner}
          </span>
        )}
      </h2>
    </>
  );
}

/**
 * The board: its sections stacked top to bottom by how much they need the owner (pinned, what
 * waits on them, what is working, then idle and ended). Each open section's cards fill rows
 * across the whole width; Idle and Ended, untouched, open partly to fill the first screen, with
 * a way to show the rest (see flowView). The measures here match FLOW.
 */
export function BoardFlow({
  sections,
  now,
  density,
  reveal,
  rootRef,
  onToggle,
  onShowAll,
  onPin,
}: {
  sections: readonly SectionView[];
  now: number;
  density: Density;
  reveal: Reveal;
  /** Where the sections start, for useFirstScreen. */
  rootRef: RefObject<HTMLDivElement | null>;
  onToggle: (id: SectionId) => void;
  onShowAll: (id: SectionId) => void;
  onPin: (entry: BoardEntry) => void;
}) {
  // It passes its sections through; each card memoizes itself.
  'use no memo';
  return (
    <div ref={rootRef} className="grid gap-6">
      {sections.map((section) => (
        <section
          key={section.id}
          aria-labelledby={`section-${section.id}`}
          data-section={section.id}
          data-view={section.view}
          className="min-w-0"
        >
          <SectionHeading section={section} now={now} onToggle={onToggle} />
          {section.view !== 'closed' && (
            <div id={`cards-${section.id}`}>
              <CardGrid
                lane={section.id}
                entries={section.shown}
                now={now}
                density={density}
                reveal={reveal}
                onPin={onPin}
              />
              {section.view === 'peek' && (
                <button
                  type="button"
                  onClick={(event) => {
                    // The button goes once the rest shows: the focus moves to the first card
                    // that was hidden.
                    const next = section.shown.length;
                    const cards = event.currentTarget.parentElement;
                    onShowAll(section.id);
                    requestAnimationFrame(() =>
                      cards
                        ?.querySelectorAll<HTMLElement>('[data-entry]')
                        [next]?.focus({ preventScroll: true }),
                    );
                  }}
                  className="press mt-3 flex h-9 items-center gap-1.5 rounded-full bg-fill px-4 font-medium text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  Show all {section.entries.length}
                  <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
                </button>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
