import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import type * as React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * A pill segmented control: one choice of a few, always one chosen, the
 * selection sliding to the chosen segment. Built on the shadcn ToggleGroup's
 * primitive, so it keeps its roving focus and arrow keys.
 */
function Segmented({
  value,
  onValueChange,
  className,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof ToggleGroupPrimitive.Root>,
  'type' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the chosen segment moves when the value does
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const update = () => {
      const on = root.querySelector<HTMLElement>('[data-state="on"]');
      const next = on ? { x: on.offsetLeft, w: on.offsetWidth } : null;
      setThumb((old) => (old && next && old.x === next.x && old.w === next.w ? old : next));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [value]);

  return (
    <ToggleGroupPrimitive.Root
      ref={ref}
      type="single"
      data-slot="segmented"
      value={value}
      onValueChange={(next) => {
        // A click on the chosen segment would clear it; a segmented control keeps one.
        if (next) onValueChange(next);
      }}
      className={cn(
        'relative inline-flex h-9 w-fit shrink-0 items-center rounded-full bg-segment p-[3px]',
        className,
      )}
      {...props}
    >
      {thumb && (
        <span
          aria-hidden="true"
          className="segment-thumb absolute top-[3px] bottom-[3px] left-0 rounded-full"
          style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }}
        />
      )}
      {children}
    </ToggleGroupPrimitive.Root>
  );
}

function SegmentedItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="segmented-item"
      className={cn(
        "press relative z-10 inline-flex h-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 font-medium text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:text-foreground [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

export { Segmented, SegmentedItem };
