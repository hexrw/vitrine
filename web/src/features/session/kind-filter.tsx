import { KindIcon } from '@/components/kind-icon';
import type { GroupCount, GroupKey } from '@/lib/kinds';
import { cn } from '@/lib/utils';

type Filter = GroupKey | 'all';

const chip =
  'inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3.5 text-muted-foreground hover:border-border-strong hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground motion-safe:transition-colors';

/** Chips that narrow the exhibits to one kind. */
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
    <fieldset className="mt-[26px] mb-5 flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">Show</legend>
      <button
        type="button"
        aria-pressed={value === 'all'}
        className={chip}
        onClick={() => onChange('all')}
      >
        Everything <Count n={total} />
      </button>
      {groups.map((g) => (
        <button
          key={g.key}
          type="button"
          aria-pressed={value === g.key}
          className={chip}
          onClick={() => onChange(g.key)}
        >
          <KindIcon group={g.key} className="size-3.5" />
          {g.label} <Count n={g.n} />
        </button>
      ))}
    </fieldset>
  );
}

function Count({ n }: { n: number }) {
  return <span className={cn('opacity-75')}>{n}</span>;
}
