import type { Item } from '@shared/types';
import { useState } from 'react';
import { EmptyState, Phrase } from '@/components/empty-state';
import { countItems, type GroupKey, groupCounts, groupOf } from '@/lib/kinds';
import { groupSections, layoutSections, type SectionGroup } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { Exhibit } from './exhibit';
import { ExhibitContext } from './exhibit-context';
import { KindFilter } from './kind-filter';
import { Lightbox } from './lightbox';

type Filter = GroupKey | 'all';
type HeadingLevel = 2 | 3;

const shows = (item: Item, filter: Filter) => filter === 'all' || groupOf(item.kind) === filter;

/**
 * A session's exhibits: the ones without a section first, then each section
 * under its name, a Before section beside the After that follows it.
 */
export function ExhibitHall({
  items,
  filterable = true,
  headingLevel = 2,
}: {
  items: readonly Item[];
  filterable?: boolean;
  headingLevel?: HeadingLevel;
}) {
  const [chosen, setChosen] = useState<Filter>('all');
  const [shot, setShot] = useState({ index: 0, open: false });

  const groups = groupCounts(countItems(items));
  // A filter whose kind is gone (removed, or moved) falls back to everything.
  const filter: Filter = groups.some((g) => g.key === chosen) ? chosen : 'all';
  const sections = groupSections(items);
  const blocks = layoutSections(sections);
  const ordered = blocks.flatMap((b) =>
    b.kind === 'pair' ? [...b.before.items, ...b.after.items] : b.group.items,
  );
  const images = ordered.filter((i) => i.kind === 'image');
  const names = sections.flatMap((s) => (s.name ? [s.name] : []));

  const context = {
    sections: names,
    openShot: (id: number) => {
      const index = images.findIndex((i) => i.id === id);
      if (index >= 0) setShot({ index, open: true });
    },
  };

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

  return (
    <ExhibitContext value={context}>
      {filterable && groups.length > 1 && (
        <KindFilter total={items.length} groups={groups} value={filter} onChange={setChosen} />
      )}
      <div className={cn('grid gap-y-12', !(filterable && groups.length > 1) && 'mt-8')}>
        {blocks.map((block) =>
          block.kind === 'single' ? (
            <Section
              key={`s:${block.group.name ?? ''}`}
              group={block.group}
              filter={filter}
              headingLevel={headingLevel}
            />
          ) : (
            <BeforeAfter
              key={`p:${block.before.name}:${block.after.name}`}
              before={block.before}
              after={block.after}
              filter={filter}
              headingLevel={headingLevel}
            />
          ),
        )}
      </div>
      <Lightbox
        images={images}
        index={Math.min(shot.index, Math.max(0, images.length - 1))}
        open={shot.open}
        onIndexChange={(index) => setShot({ index, open: true })}
        onClose={() => setShot((s) => ({ ...s, open: false }))}
      />
    </ExhibitContext>
  );
}

function BeforeAfter({
  before,
  after,
  filter,
  headingLevel,
}: {
  before: SectionGroup;
  after: SectionGroup;
  filter: Filter;
  headingLevel: HeadingLevel;
}) {
  const both =
    before.items.some((i) => shows(i, filter)) && after.items.some((i) => shows(i, filter));
  return (
    <div className={cn('grid gap-x-8 gap-y-12', both && 'lg:grid-cols-2')}>
      <Section group={before} filter={filter} headingLevel={headingLevel} narrow={both} />
      <Section group={after} filter={filter} headingLevel={headingLevel} narrow={both} />
    </div>
  );
}

function Section({
  group,
  filter,
  headingLevel,
  narrow = false,
}: {
  group: SectionGroup;
  filter: Filter;
  headingLevel: HeadingLevel;
  narrow?: boolean;
}) {
  const visible = group.items.filter((i) => shows(i, filter)).length;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section hidden={visible === 0} className="min-w-0" aria-label={group.name ?? undefined}>
      {group.name && (
        <Heading className="mb-3.5 flex items-baseline gap-2 break-words font-semibold text-lg">
          {group.name}
          <span className="font-normal text-base text-muted-foreground">
            {visible}
            <span className="sr-only">{visible === 1 ? ' exhibit' : ' exhibits'}</span>
          </span>
        </Heading>
      )}
      <div
        className={cn(
          'grid gap-x-[22px] gap-y-[26px]',
          narrow
            ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))]'
            : 'grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))]',
        )}
      >
        {group.items.map((item) => (
          <Exhibit key={item.id} item={item} hidden={!shows(item, filter)} />
        ))}
      </div>
    </section>
  );
}
