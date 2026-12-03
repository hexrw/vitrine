import type { Item } from '@shared/types';
import { Ellipsis, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRestoreItem, useTrashItem } from '@/api/item-mutations';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { fileUrl } from '@/lib/files';
import { KIND_LABEL } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { EditItemDialog } from './edit-item-dialog';

/** Moves an item to the trash at once; the toast offers it back. */
function useMoveToTrash(item: Item) {
  const trash = useTrashItem(item.sessionId, item.id);
  const restore = useRestoreItem();
  const kind = KIND_LABEL[item.kind].toLowerCase();
  // Promises rather than mutate's callbacks: the exhibit, and this menu, leave the page as
  // soon as the item is in the trash, and mutate's callbacks do not outlive them.
  const undo = () =>
    restore.mutateAsync({ itemId: item.id, sessionId: item.sessionId }).catch((error: Error) => {
      toast.error(`Could not bring the ${kind} back`, { description: error.message });
    });
  return () =>
    trash.mutateAsync().then(
      () =>
        toast.success('Moved to trash', {
          description: item.title ?? `The ${kind}`,
          action: { label: 'Undo', onClick: () => void undo() },
        }),
      (error: Error) => toast.error(`Could not remove the ${kind}`, { description: error.message }),
    );
}

/** The one control on a placard: a menu to edit the words, open the file or move it to the trash. */
export function ItemActions({ item, className }: { item: Item; className?: string }) {
  const [editing, setEditing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const kind = KIND_LABEL[item.kind].toLowerCase();
  const name = item.title ? `“${item.title}”` : `this ${kind}`;
  const file = item.objectKey ? fileUrl(item.objectKey) : null;
  const moveToTrash = useMoveToTrash(item);
  // A dialog opened from the menu hands focus back to the menu's button.
  const backToMenu = (event: Event) => {
    event.preventDefault();
    triggerRef.current?.focus();
  };

  return (
    <div className={cn('flex shrink-0 items-center', className)}>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                ref={triggerRef}
                variant="ghost"
                size="icon-sm"
                aria-label={`Edit ${name} or move it to the trash`}
                aria-keyshortcuts="e"
                className="text-muted-foreground"
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Edit or move to trash</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-52 p-1.5">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            Edit the placard…
          </DropdownMenuItem>
          {file && (
            <DropdownMenuItem asChild className="text-popover-foreground">
              <a href={file} target="_blank" rel="noopener">
                <ExternalLink aria-hidden="true" />
                Open the file
              </a>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void moveToTrash()}>
            <Trash2 aria-hidden="true" />
            Move to trash
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* The e key (use-exhibit-keys) clicks this to open the editor without the menu. */}
      <button
        type="button"
        hidden
        tabIndex={-1}
        data-edit-trigger=""
        aria-label={`Edit ${name}`}
        onClick={() => setEditing(true)}
      />
      <EditItemDialog
        item={item}
        open={editing}
        onOpenChange={setEditing}
        onCloseAutoFocus={backToMenu}
      />
    </div>
  );
}
