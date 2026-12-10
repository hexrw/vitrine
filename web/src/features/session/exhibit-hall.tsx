import type { Item } from '@shared/types';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { EmptyState, Phrase } from '@/components/empty-state';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { sectionAnchors, UNSECTIONED } from '@/lib/anchors';
import { countItems, type GroupKey, groupCounts, groupOf } from '@/lib/kinds';
import { groupSections, kindRuns, layoutSections, type SectionGroup } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { Exhibit } from './exhibit';
import { ExhibitContext } from './exhibit-context';
import { KindFilter } from './kind-filter';
import { Lightbox, type Shot } from './lightbox';
import { type IndexEntry, jumpTo, SectionIndex } from './section-index';

type Filter = GroupKey | 'all';
type HeadingLevel = 2 | 3;

const shows = (item: Item, filter: Filter) => filter === 'all' || groupOf(item.kind) === filter;

interface Placed {
  group: SectionGroup;
  anchor: string;
}

/**
 * A session's exhibits: the ones without a section first, then each section
 * under its name, a Before section beside the After that follows it. A page
 * with sections gets an index that says where you are and jumps in one click.
 */
export function ExhibitHall({
  items,
  filterable = true,
  headingLevel = 2,
  anchorPrefix = '',
}: {
  items: readonly Item[];
  filterable?: boolean;
  headingLevel?: HeadingLevel;
  /** Keeps anchors apart when several sessions share a page. */
  anchorPrefix?: string;
}) {
  const [chosen, setChosen] = useState<Filter>('all');
  const [shot, setShot] = useState({ index: 0, open: false });
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());

  const groups = groupCounts(countItems(items));
  // A filter whose kind is gone (removed, or moved) falls back to everything.
  const filter: Filter = groups.some((g) => g.key === chosen) ? chosen : 'all';
  const sections = groupSections(items);
  const anchors = sectionAnchors(sections.map((s) => s.name)).map((a) => anchorPrefix + a);
  const placed: Placed[] = sections.map((group, i) => ({ group, anchor: anchors[i] ?? '' }));
  const named = sections.filter((s) => s.name !== null).length;
  // An index only helps once there is more than one place to go.
  const indexed = filterable && named >= 2;

  const blocks = layoutSections(sections).map((block) =>
    block.kind === 'pair'
      ? {
          kind: 'pair' as const,
          before: place(placed, block.before),
          after: place(placed, block.after),
        }
      : { kind: 'single' as const, one: place(placed, block.group) },
  );
  const ordered = blocks.flatMap((b) => (b.kind === 'pair' ? [b.before, b.after] : [b.one]));
  const shots: Shot[] = ordered.flatMap(({ group }) =>
    group.items
      .filter((i) => i.kind === 'image')
      .map((item) => ({ item, section: group.name ?? (named > 0 ? UNSECTIONED : null) })),
  );
  const names = sections.flatMap((s) => (s.name ? [s.name] : []));

  const entries: IndexEntry[] = ordered.map(({ group, anchor }) => ({
    anchor,
    label: group.name ?? UNSECTIONED,
    count: group.items.filter((i) => shows(i, filter)).length,
  }));

  const setOpen = (anchor: string, open: boolean) =>
    setClosed((old) => {
      if (open === !old.has(anchor)) return old;
      const next = new Set(old);
      if (open) next.delete(anchor);
      else next.add(anchor);
      return next;
    });

  const go = (anchor: string) => {
    setOpen(anchor, true);
    // Opening a closed section renders it first; then scroll to it.
    requestAnimationFrame(() => jumpTo(anchor));
  };

  // A link to a section (/s/<id>#<section>) opens it and scrolls to it once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on arrival
  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (hash && anchors.includes(hash)) requestAnimationFrame(() => jumpTo(hash, false));
  }, []);

  const openShot = (id: number) => {
    const index = shots.findIndex((s) => s.item.id === id);
    if (index >= 0) setShot({ index, open: true });
  };
  const context = { sections: names, openShot, openItem: openShot };

  if (items.length === 0) {
    return (
      <EmptyState title="Nothing to show yet">
        <p>
          This session has not put anything in Vitrine. Ask it:{' '}
          <Phrase>show me this with vitrine</Phrase>.
        </p>
      </EmptyState>
    );
  }

  const allClosed = indexed && ordered.every(({ anchor }) => closed.has(anchor));
  const section = (p: Placed) => (
    <Section
      key={p.anchor}
      group={p.group}
      anchor={p.anchor}
      filter={filter}
      headingLevel={headingLevel}
      titled={indexed || p.group.name !== null}
      open={!closed.has(p.anchor)}
      onOpenChange={(open) => setOpen(p.anchor, open)}
    />
  );

  return (
    <ExhibitContext value={context}>
      <div
        className={cn(
          'mt-8',
          indexed && 'xl:grid xl:grid-cols-[12.5rem_minmax(0,1fr)] xl:items-start xl:gap-x-8',
        )}
      >
        {indexed && (
          <SectionIndex
            entries={entries}
            onJump={go}
            allClosed={allClosed}
            onToggleAll={() =>
              setClosed(allClosed ? new Set() : new Set(ordered.map((p) => p.anchor)))
            }
          />
        )}
        <div className="min-w-0">
          {filterable && groups.length > 1 && (
            <KindFilter
              total={items.length}
              groups={groups}
              value={filter}
              onChange={setChosen}
              className="mb-6"
            />
          )}
          <div className="grid gap-y-8">
            {blocks.map((block) =>
              block.kind === 'single' ? (
                section(block.one)
              ) : (
                <BeforeAfter
                  key={`${block.before.anchor}:${block.after.anchor}`}
                  both={
                    block.before.group.items.some((i) => shows(i, filter)) &&
                    block.after.group.items.some((i) => shows(i, filter))
                  }
                >
                  {section(block.before)}
                  {section(block.after)}
                </BeforeAfter>
              ),
            )}
          </div>
        </div>
      </div>
      <Lightbox
        shots={shots}
        index={Math.min(shot.index, Math.max(0, shots.length - 1))}
        open={shot.open}
        onIndexChange={(index) => setShot({ index, open: true })}
        onClose={() => setShot((s) => ({ ...s, open: false }))}
      />
    </ExhibitContext>
  );
}

function place(placed: readonly Placed[], group: SectionGroup): Placed {
  return placed.find((p) => p.group === group) ?? { group, anchor: '' };
}

function BeforeAfter({ both, children }: { both: boolean; children: ReactNode }) {
  // Each side is its own size container, so its wall takes a column count for half the width.
  return <div className={cn('grid gap-x-8 gap-y-8', both && 'lg:grid-cols-2')}>{children}</div>;
}

function Section({
  group,
  anchor,
  filter,
  headingLevel,
  titled,
  open,
  onOpenChange,
}: {
  group: SectionGroup;
  anchor: string;
  filter: Filter;
  headingLevel: HeadingLevel;
  /** Whether the section shows its name; the unsectioned group only does beside named ones. */
  titled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const visible = group.items.filter((i) => shows(i, filter)).length;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const label = group.name ?? UNSECTIONED;
  const headingId = `${anchor}-heading`;
  const body = <Wall items={group.items} filter={filter} />;

  return (
    <section
      id={anchor || undefined}
      hidden={visible === 0}
      aria-labelledby={titled ? headingId : undefined}
      className="lazy-section wall-host min-w-0 scroll-mt-28 xl:scroll-mt-20"
    >
      {titled ? (
        <Collapsible open={open} onOpenChange={onOpenChange}>
          <Heading id={headingId} tabIndex={-1} className="mb-4 outline-none">
            <CollapsibleTrigger className="press group -ml-2 inline-flex max-w-full items-baseline gap-2 rounded-full px-2 py-1 text-left font-semibold text-[1.0625rem] tracking-[-0.015em] outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 self-center text-muted-foreground transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded:rotate-90"
              />
              <span className="break-words">{label}</span>
              <span className="font-normal text-muted-foreground text-sm">
                {visible}
                <span className="sr-only">{visible === 1 ? ' exhibit' : ' exhibits'}</span>
              </span>
            </CollapsibleTrigger>
          </Heading>
          {/* Kept mounted while closed, so reopening re-creates nothing inside. */}
          <CollapsibleContent forceMount hidden={!open}>
            {body}
          </CollapsibleContent>
        </Collapsible>
      ) : (
        body
      )}
    </section>
  );
}

/**
 * A section's exhibits on the uniform wall: every screenshot in the same frame
 * on a regular grid, a video across two columns, everything else across the row.
 * Its parent must be a size container (`wall-host`).
 */
export function Wall({ items, filter = 'all' }: { items: readonly Item[]; filter?: Filter }) {
  return (
    <div className="grid gap-y-6">
      {kindRuns(items).map((run) => (
        <div key={`${run.kind}:${run.items[0]?.id}`} className="wall">
          {run.items.map((item) => (
            <Exhibit key={item.id} item={item} hidden={!shows(item, filter)} />
          ))}
        </div>
      ))}
    </div>
  );
}
