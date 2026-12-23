import { ListFilter } from 'lucide-react';
import { Fragment } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type FilterGroup, filtersOn, filtersText } from '@/lib/filter-menu';
import { FILTERS } from '@/lib/glossary';
import { cn } from '@/lib/utils';

/**
 * A page's filters beyond its first row of chips, behind one button of the chips' height that says
 * how many are on. A choice leaves the menu open, so two filters take one visit.
 */
export function FilterMenu({
  groups,
  className,
}: {
  groups: readonly FilterGroup[];
  className?: string;
}) {
  const on = filtersOn(groups);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={FILTERS.count(on)}
          title={filtersText(groups) || undefined}
          className={cn('h-7 bg-fill px-3', on > 0 && 'bg-tint text-tint-ink', className)}
        >
          <ListFilter aria-hidden="true" />
          {FILTERS.name}
          {on > 0 && <span className="tabular-nums">{on}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {groups.map((g, i) => (
          <Fragment key={g.label}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {g.label}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup aria-label={g.label} value={g.value} onValueChange={g.onChange}>
              {g.options.map((o) => (
                <DropdownMenuRadioItem
                  key={o.value}
                  value={o.value}
                  onSelect={(event) => event.preventDefault()}
                  className="pointer-coarse:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.count !== undefined && (
                    <span className="text-muted-foreground tabular-nums">{o.count}</span>
                  )}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
