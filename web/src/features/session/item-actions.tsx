import type { Item } from '@shared/types';
import { Ellipsis, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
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
import { EditItemDialog, RemoveItemDialog } from './edit-item-dialog';

/** The one control on a placard: a menu to edit the words, open the file or remove the exhibit. */
export function ItemActions({ item, className }: { item: Item; className?: string }) {
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const kind = KIND_LABEL[item.kind].toLowerCase();
  const name = item.title ? `“${item.title}”` : `this ${kind}`;
  const file = item.objectKey ? fileUrl(item.objectKey) : null;

  const onOpenChange = (which: 'edit' | 'remove') => (open: boolean) =>
    setDialog(open ? which : null);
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
                aria-label={`Edit or remove ${name}`}
                aria-keyshortcuts="e"
                className="text-muted-foreground"
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Edit or remove</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-52 p-1.5">
          <DropdownMenuItem onSelect={() => setDialog('edit')}>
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
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog('remove')}>
            <Trash2 aria-hidden="true" />
            Remove…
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
        onClick={() => setDialog('edit')}
      />
      <EditItemDialog
        item={item}
        open={dialog === 'edit'}
        onOpenChange={onOpenChange('edit')}
        onCloseAutoFocus={backToMenu}
      />
      <RemoveItemDialog
        item={item}
        open={dialog === 'remove'}
        onOpenChange={onOpenChange('remove')}
        onCloseAutoFocus={backToMenu}
      />
    </div>
  );
}
