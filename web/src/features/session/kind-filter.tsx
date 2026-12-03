import { KindIcon } from '@/components/kind-icon';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { GroupCount, GroupKey } from '@/lib/kinds';
import { cn } from '@/lib/utils';

type Filter = GroupKey | 'all';

const isFilter = (value: string, groups: GroupCount[]): value is Filter =>
  value === 'all' || groups.some((g) => g.key === value);

/** Chips that narrow the exhibits to one kind; on a phone, a select with the same choices. */
export function KindFilter({
  total,
  groups,
  value,
  onChange,
  className,
}: {
  total: number;
  groups: GroupCount[];
  value: Filter;
  onChange: (filter: Filter) => void;
  className?: string;
}) {
  const choose = (next: string) => {
    if (isFilter(next, groups)) onChange(next);
  };
  return (
    <div className={className}>
      <ToggleGroup
        type="single"
        aria-label="Show"
        variant="default"
        size="sm"
        spacing={1.5}
        value={value}
        onValueChange={choose}
        className="flex-wrap max-sm:hidden"
      >
        <ToggleGroupItem value="all" className="chip bg-fill px-3">
          Everything <Count n={total} className="font-normal opacity-75" />
        </ToggleGroupItem>
        {groups.map((g) => (
          <ToggleGroupItem key={g.key} value={g.key} className="chip bg-fill px-3">
            <KindIcon group={g.key} className="size-3.5" />
            {g.label} <Count n={g.n} className="font-normal opacity-75" />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Select value={value} onValueChange={choose}>
        <SelectTrigger aria-label="Show" className="w-full border-transparent bg-fill sm:hidden">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          <SelectItem value="all">
            Everything <Count n={total} className="text-muted-foreground" />
          </SelectItem>
          {groups.map((g) => (
            <SelectItem key={g.key} value={g.key}>
              <KindIcon group={g.key} className="size-3.5" />
              {g.label} <Count n={g.n} className="text-muted-foreground" />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Count({ n, className }: { n: number; className?: string }) {
  return <span className={cn('tabular-nums', className)}>{n}</span>;
}
