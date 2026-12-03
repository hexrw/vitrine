import { KindIcon } from '@/components/kind-icon';
import { Segmented, SegmentedItem } from '@/components/ui/segmented';
import type { GroupCount, GroupKey } from '@/lib/kinds';

type Filter = GroupKey | 'all';

const isFilter = (value: string, groups: GroupCount[]): value is Filter =>
  value === 'all' || groups.some((g) => g.key === value);

/** A segmented control that narrows the exhibits to one kind. */
export function KindFilter({
  total,
  groups,
  value,
  onChange,
}: {
  total: number;
  groups: GroupCount[];
  value: Filter;
  onChange: (filter: Filter) => void;
}) {
  return (
    <div className="mb-6 max-w-full overflow-x-auto [scrollbar-width:none]">
      <Segmented
        aria-label="Show"
        value={value}
        onValueChange={(next) => {
          if (isFilter(next, groups)) onChange(next);
        }}
      >
        <SegmentedItem value="all">
          Everything <Count n={total} />
        </SegmentedItem>
        {groups.map((g) => (
          <SegmentedItem key={g.key} value={g.key}>
            <KindIcon group={g.key} className="size-3.5" />
            {g.label} <Count n={g.n} />
          </SegmentedItem>
        ))}
      </Segmented>
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="text-muted-foreground tabular-nums">{n}</span>;
}
