import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { currentSection } from '@/lib/anchors';
import { cn } from '@/lib/utils';

export interface IndexEntry {
  anchor: string;
  label: string;
  /** Exhibits the current kind filter shows in the section. */
  count: number;
}

/** Where a section's top counts as reached: below the top bar and the index strip. */
const LINE = 140;

/** Scrolls a section to the top at once (a smooth scroll lands wrong past unrendered sections). */
export function jumpTo(anchor: string, remember = true): void {
  const el = document.getElementById(anchor);
  if (!el) return;
  el.scrollIntoView({ block: 'start' });
  // Sections above may change size as they render; settle once more.
  requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  if (remember) window.history.replaceState(window.history.state, '', `#${anchor}`);
  el.querySelector<HTMLElement>('h2, h3')?.focus({ preventScroll: true });
}

function useCurrent(anchors: readonly string[]): number {
  const [current, setCurrent] = useState(-1);
  const key = anchors.join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the anchors are read through their key
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const tops = anchors.map((anchor) => {
        const el = document.getElementById(anchor);
        return el && !el.hidden ? el.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
      });
      const root = document.documentElement;
      const atEnd = window.innerHeight + window.scrollY >= root.scrollHeight - 4;
      setCurrent(currentSection(tops, LINE, atEnd && window.scrollY > 0));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [key]);
  return current;
}

/**
 * The sections of a long page: a rail beside the exhibits on a wide screen, a
 * strip that stays under the top bar on a narrow one. The section being read
 * is marked; one click goes to any other.
 */
export function SectionIndex({
  entries,
  onJump,
  allClosed,
  onToggleAll,
}: {
  entries: readonly IndexEntry[];
  onJump: (anchor: string) => void;
  allClosed: boolean;
  onToggleAll: () => void;
}) {
  const shown = entries.filter((e) => e.count > 0);
  const current = useCurrent(shown.map((e) => e.anchor));
  const listRef = useRef<HTMLOListElement>(null);

  // On the strip, keep the marked section in sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the marked section changes
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!list || !item || list.scrollWidth <= list.clientWidth) return;
    const left = item.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft || left + item.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollTo({ left: Math.max(0, left - 16) });
    }
  }, [current]);

  const toggleLabel = allClosed ? 'Open every section' : 'Close every section';
  return (
    <nav
      aria-label="Sections"
      className="glass-bar sticky top-12 z-20 -mx-4 mb-6 flex items-center gap-1 px-4 py-2 sm:-mx-6 sm:px-6 xl:top-20 xl:mx-0 xl:mb-0 xl:block xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:bg-transparent xl:p-0 xl:text-foreground xl:shadow-none xl:backdrop-filter-none"
    >
      <div className="flex shrink-0 items-center justify-between xl:mb-2 xl:pl-2">
        <p className="font-medium text-muted-foreground text-xs max-xl:sr-only">
          {shown.length} sections
        </p>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={onToggleAll}
          className="text-glass-ink-soft xl:text-muted-foreground"
        >
          {allClosed ? (
            <ChevronsUpDown aria-hidden="true" />
          ) : (
            <ChevronsDownUp aria-hidden="true" />
          )}
        </Button>
      </div>
      <ol
        ref={listRef}
        className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] xl:grid xl:gap-0.5 xl:overflow-visible"
      >
        {shown.map((entry, i) => (
          <li key={entry.anchor} className="shrink-0 xl:shrink">
            <a
              href={`#${entry.anchor}`}
              aria-current={i === current ? 'location' : undefined}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                onJump(entry.anchor);
              }}
              className={cn(
                'press flex items-baseline justify-between gap-3 whitespace-nowrap rounded-full px-3 py-1.5 text-glass-ink-soft text-sm no-underline outline-none hover:bg-accent hover:text-glass-ink focus-visible:ring-[3px] focus-visible:ring-ring/50 xl:whitespace-normal xl:rounded-xl xl:px-2.5 xl:text-muted-foreground xl:hover:text-foreground',
                'aria-[current=location]:bg-accent aria-[current=location]:font-medium aria-[current=location]:text-glass-ink xl:aria-[current=location]:bg-card xl:aria-[current=location]:text-foreground xl:aria-[current=location]:shadow-card',
              )}
            >
              <span className="xl:line-clamp-2">{entry.label}</span>
              <span className="text-xs tabular-nums opacity-70">{entry.count}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
