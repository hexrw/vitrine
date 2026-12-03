import { type Counts, countLabel, groupCounts } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { KindIcon } from './kind-icon';

/** An icon and a number per kind: how much there is to look at. */
export function KindCounts({
  counts,
  className,
  limit,
}: {
  counts: Counts;
  className?: string;
  /** Show only the kinds with the most items. */
  limit?: number;
}) {
  const all = groupCounts(counts);
  const groups = limit ? [...all].sort((a, b) => b.n - a.n).slice(0, limit) : all;
  if (groups.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap gap-x-3 gap-y-1 text-sm', className)}>
      {groups.map((g) => {
        const label = countLabel(g, g.n);
        return (
          <li key={g.key} title={label} className="inline-flex items-center gap-1">
            <KindIcon group={g.key} className="size-3.5 opacity-75" />
            <span aria-hidden="true">{g.n}</span>
            <span className="sr-only">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}
