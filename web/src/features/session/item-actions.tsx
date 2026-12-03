import type { Item } from '@shared/types';
import { cn } from '@/lib/utils';
import { EditItemDialog } from './edit-item-dialog';

/** The one control on a placard: Edit, whose dialog also removes the exhibit. */
export function ItemActions({ item, className }: { item: Item; className?: string }) {
  return (
    <div className={cn('flex shrink-0 items-center', className)}>
      <EditItemDialog item={item} />
    </div>
  );
}
