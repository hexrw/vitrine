import { ChevronDown, ChevronsDownUp, ChevronsUpDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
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
  // Sections near the way render as they come close and change size (a phone stacks every
  // shot full width); scroll again each frame until the section stays put.
  let last = el.getBoundingClientRect().top;
  let still = 0;
  let frames = 0;
  const settle = () => {
    const moved = Math.abs(el.getBoundingClientRect().top - last) >= 1;
    still = moved ? 0 : still + 1;
    if (still >= 3 || frames++ > 40) return;
    if (moved) {
      el.scrollIntoView({ block: 'start' });
      last = el.getBoundingClientRect().top;
    }
    requestAnimationFrame(settle);
  };
  requestAnimationFrame(settle);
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

/** A section's link: a click jumps there; a modified click opens the link as links do. */
function SectionLink({
  entry,
  current,
  onJump,
  className,
}: {
  entry: IndexEntry;
  current: boolean;
  onJump: (anchor: string) => void;
  className: string;
}) {
  return (
    <a
      href={`#${entry.anchor}`}
      aria-current={current ? 'location' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        onJump(entry.anchor);
      }}
      className={className}
    >
      <span className="xl:line-clamp-2">{entry.label}</span>
      <span className="font-normal text-xs tabular-nums">{entry.count}</span>
    </a>
  );
}

/**
 * The sections of a long page: a rail beside the exhibits on a wide screen, a
 * floating strip under the top bar on a narrower one, and on a phone a button
 * naming the section being read that opens the whole index in a sheet. The
 * section being read is marked; one click goes to any other.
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
  const [sheet, setSheet] = useState(false);
  // A jump chosen in the sheet waits until the sheet has closed and let go of focus.
  const pending = useRef<string | null>(null);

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
  const here = shown[Math.max(0, current)];
  const toggle = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={toggleLabel}
          onClick={onToggleAll}
          className="shrink-0 text-muted-foreground"
        >
          {allClosed ? (
            <ChevronsUpDown aria-hidden="true" />
          ) : (
            <ChevronsDownUp aria-hidden="true" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{toggleLabel}</TooltipContent>
    </Tooltip>
  );

  return (
    <nav
      aria-label="Sections"
      className="max-xl:glass sticky top-[3.875rem] z-20 mb-6 flex items-center gap-1 rounded-full p-1.5 xl:top-20 xl:mb-0 xl:block xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:rounded-none xl:p-0"
    >
      <Sheet
        open={sheet}
        onOpenChange={(open) => {
          setSheet(open);
          if (open) pending.current = null;
        }}
      >
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 justify-between gap-3 pr-2.5 pl-3.5 md:hidden"
          >
            <span className="truncate font-semibold">{here?.label ?? 'Sections'}</span>
            <span className="flex shrink-0 items-center gap-1 font-normal text-muted-foreground">
              <span className="tabular-nums">
                {Math.max(0, current) + 1} of {shown.length}
              </span>
              <ChevronDown aria-hidden="true" />
            </span>
          </Button>
        </SheetTrigger>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="inset-x-2 bottom-2 gap-2 rounded-[2rem] border pb-[max(env(safe-area-inset-bottom),0.75rem)]"
          onCloseAutoFocus={(event) => {
            const anchor = pending.current;
            if (!anchor) return;
            pending.current = null;
            event.preventDefault();
            onJump(anchor);
          }}
        >
          <div aria-hidden="true" className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-fill" />
          <SheetHeader className="flex-row items-center justify-between gap-3 px-5 pt-1 pb-0">
            <div className="grid gap-0.5">
              <SheetTitle className="text-[1.0625rem]">Sections</SheetTitle>
              <SheetDescription>{shown.length} in this session</SheetDescription>
            </div>
            <SheetClose asChild>
              <Button variant="secondary" size="icon-sm" aria-label="Close">
                <X aria-hidden="true" />
              </Button>
            </SheetClose>
          </SheetHeader>
          <ScrollArea className="px-2 *:data-[slot=scroll-area-viewport]:max-h-[60dvh]">
            <ol className="grid gap-0.5 pb-1">
              {shown.map((entry, i) => (
                <li key={entry.anchor}>
                  <SectionLink
                    entry={entry}
                    current={i === current}
                    onJump={(anchor) => {
                      pending.current = anchor;
                      setSheet(false);
                    }}
                    className="press flex min-h-11 items-center justify-between gap-3 rounded-2xl px-3.5 py-2 text-[0.9375rem] text-foreground no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=location]:bg-accent aria-[current=location]:font-semibold"
                  />
                </li>
              ))}
            </ol>
          </ScrollArea>
          <div className="flex justify-center px-3">
            <Button variant="ghost" size="sm" onClick={onToggleAll}>
              {allClosed ? (
                <ChevronsUpDown aria-hidden="true" />
              ) : (
                <ChevronsDownUp aria-hidden="true" />
              )}
              {toggleLabel}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
      <div className="flex shrink-0 items-center justify-between max-md:order-last xl:mb-2 xl:pl-2">
        <p className="font-medium text-muted-foreground text-xs max-xl:sr-only">
          {shown.length} sections
        </p>
        {toggle}
      </div>
      <ol
        ref={listRef}
        className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] max-md:hidden xl:grid xl:gap-0.5 xl:overflow-visible"
      >
        {shown.map((entry, i) => (
          <li key={entry.anchor} className="shrink-0 xl:shrink">
            <SectionLink
              entry={entry}
              current={i === current}
              onJump={onJump}
              className={cn(
                'press flex items-baseline justify-between gap-3 whitespace-nowrap rounded-full px-3 py-1.5 text-muted-foreground text-sm no-underline outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 xl:whitespace-normal xl:rounded-xl xl:px-2.5',
                'aria-[current=location]:bg-accent aria-[current=location]:font-medium aria-[current=location]:text-foreground xl:aria-[current=location]:bg-card xl:aria-[current=location]:shadow-card',
              )}
            />
          </li>
        ))}
      </ol>
    </nav>
  );
}
