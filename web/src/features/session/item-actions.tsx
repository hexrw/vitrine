import type { Item } from '@shared/types';
import { useEffect, useState } from 'react';
import { useDeleteItem } from '@/api/mutations';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { EditItemDialog } from './edit-item-dialog';

/** Edit and Remove. On a pointer that hovers they show with the exhibit; elsewhere always. */
export function ItemActions({ item, className }: { item: Item; className?: string }) {
  return (
    <div className={cn('exhibit-actions flex shrink-0 items-center gap-0.5', className)}>
      <EditItemDialog item={item} />
      <RemoveButton item={item} />
    </div>
  );
}

const ARMED_MS = 3500;

/** Removing needs a second click within a few seconds. */
function RemoveButton({ item }: { item: Item }) {
  const [armed, setArmed] = useState(false);
  const remove = useDeleteItem(item.sessionId, item.id);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  let label = 'Remove';
  if (remove.isPending) label = 'Removing';
  else if (remove.isError) label = 'Could not remove, try again';
  else if (armed) label = 'Remove for good?';

  return (
    <Button
      variant={armed || remove.isError ? 'danger' : 'quiet'}
      size="xs"
      data-armed={armed || remove.isError ? '' : undefined}
      disabled={remove.isPending}
      aria-live="polite"
      onClick={() => {
        if (!armed) {
          remove.reset();
          setArmed(true);
          return;
        }
        setArmed(false);
        remove.mutate();
      }}
    >
      {label}
    </Button>
  );
}
