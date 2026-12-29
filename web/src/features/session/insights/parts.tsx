import { RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

/** A row's body while its data loads: flat bars at the size of the lines to come. */
export function RowLoading({ lines = 3, label }: { lines?: number; label: string }) {
  const widths = ['w-[92%]', 'w-[78%]', 'w-[86%]', 'w-[60%]', 'w-[70%]', 'w-[48%]'];
  return (
    <div role="status" aria-label={label} className="grid max-w-[74ch] gap-2.5 py-1">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton
          key={widths[i % widths.length]}
          className={cn('h-4', widths[i % widths.length])}
        />
      ))}
    </div>
  );
}

/** What failed, inside the row that failed, and a way to try again. */
export function RowError({
  what,
  error,
  onRetry,
}: {
  what: string;
  error: Error;
  onRetry: () => void;
}) {
  const reason =
    error instanceof ApiError && error.unreachable
      ? 'the Vitrine server did not answer'
      : `the server said: ${error.message}`;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm">
      <span>
        Could not load {what}: {reason}.
      </span>
      <Button variant="ghost" size="sm" onClick={onRetry} className="-ml-2 text-link">
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </p>
  );
}

/** A row of choice chips (one chosen): the report switcher, the diff's views. */
export function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      variant="default"
      size="sm"
      spacing={0.5}
      value={value}
      onValueChange={(next) => {
        const option = options.find((o) => o.value === next);
        if (option) onChange(option.value);
      }}
      className={cn('flex-wrap phone:gap-y-4', className)}
    >
      {options.map((o) => (
        <ToggleGroupItem
          key={o.value}
          value={o.value}
          title={o.title}
          className="chip h-7 bg-transparent px-2.5 font-normal text-muted-foreground hover:bg-fill hover:text-foreground data-[state=on]:bg-fill-strong data-[state=on]:font-semibold data-[state=on]:text-foreground"
        >
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
