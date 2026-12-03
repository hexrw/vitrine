import { ListFilter, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  type DataFilter,
  FILTER_LABEL,
  FILTER_OPS,
  type FilterOp,
  isFilterOp,
  takesValue,
} from '@/lib/data';
import { cn } from '@/lib/utils';

/** A column's filter: an operator and a value, applied by the server. */
export function ColumnFilter({
  column,
  current,
  onApply,
}: {
  column: string;
  /** This column's filter now, if any. */
  current: DataFilter | null;
  /** The new filter, or null to clear it. */
  onApply: (filter: DataFilter | null) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [op, setOp] = useState<FilterOp>(current?.op ?? 'eq');
  const [value, setValue] = useState(current?.value ?? '');
  const apply = () => {
    onApply({ column, op, value: takesValue(op) ? value : '' });
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setOp(current?.op ?? 'eq');
          setValue(current?.value ?? '');
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={current ? `Change the filter on ${column}` : `Filter by ${column}`}
          className={cn(
            'grid size-6 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
            current ? 'text-tint-ink' : 'text-muted-foreground/70',
          )}
        >
          <ListFilter aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <p className="font-medium text-sm">{column}</p>
          <Select
            value={op}
            onValueChange={(next) => {
              if (isFilterOp(next)) setOp(next);
            }}
          >
            <SelectTrigger size="sm" aria-label="How to compare" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTER_OPS.map((o) => (
                <SelectItem key={o} value={o}>
                  {FILTER_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {takesValue(op) && (
            <Input
              id={`${id}-value`}
              aria-label="Value"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="Value"
              className="h-8"
              autoFocus
            />
          )}
          <div className="flex justify-end gap-2 pt-1">
            {current && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onApply(null);
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            )}
            <Button type="submit" size="sm">
              Filter
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** The filters in force, each with a way to remove it. */
export function FilterChips({
  filters,
  onRemove,
}: {
  filters: readonly DataFilter[];
  onRemove: (index: number) => void;
}) {
  if (filters.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label="Filters">
      {filters.map((f, i) => (
        <li
          key={`${f.column}:${f.op}:${f.value}`}
          className="inline-flex h-7 items-center gap-1 rounded-full bg-tint pr-1 pl-3 text-sm text-tint-ink"
        >
          <span>
            <span className="font-medium">{f.column}</span> {FILTER_LABEL[f.op]}
            {takesValue(f.op) && <> “{f.value}”</>}
          </span>
          <button
            type="button"
            aria-label={`Remove the filter on ${f.column}`}
            onClick={() => onRemove(i)}
            className="grid size-5 place-items-center rounded-full outline-none hover:bg-tint-ink/15 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}
