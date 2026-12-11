import type { Item } from '@shared/types';
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  ExternalLink,
  FolderInput,
  ImageUp,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRestoreItem, useTrashItem } from '@/api/item-mutations';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toastFailure } from '@/features/errors/toast-failure';
import { fileUrl } from '@/lib/files';
import { EDIT_CAPTION } from '@/lib/glossary';
import { KIND_LABEL } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { EditItemDialog } from './edit-item-dialog';
import { useExhibitContext } from './exhibit-context';

/** Moves an item to the trash at once; the toast offers it back. */
function useMoveToTrash(item: Item) {
  const trash = useTrashItem(item.sessionId, item.id);
  const restore = useRestoreItem();
  const kind = KIND_LABEL[item.kind].toLowerCase();
  // Promises rather than mutate's callbacks: the exhibit, and this menu, leave the page as
  // soon as the item is in the trash, and mutate's callbacks do not outlive them.
  const undo = () =>
    restore.mutateAsync({ itemId: item.id, sessionId: item.sessionId }).catch((error: Error) => {
      toastFailure(`Could not bring the ${kind} back`, error);
    });
  return () =>
    trash.mutateAsync().then(
      () =>
        toast.success('Moved to trash', {
          description: item.title ?? `The ${kind}`,
          action: { label: 'Undo', onClick: () => void undo() },
        }),
      (error: Error) => toastFailure(`Could not remove the ${kind}`, error),
    );
}

/** The one control under an exhibit: a menu to edit its words, open the file or move it to the trash. */
export function ItemActions({ item, className }: { item: Item; className?: string }) {
  const [editing, setEditing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const kind = KIND_LABEL[item.kind].toLowerCase();
  const name = item.title ? `“${item.title}”` : `this ${kind}`;
  const file = item.objectKey ? fileUrl(item.objectKey) : null;
  const moveToTrash = useMoveToTrash(item);
  const { order, sections } = useExhibitContext();
  const here = item.section?.trim() || null;
  const elsewhere = sections.filter((name) => name !== here);
  // A screenshot, or a video with a poster, can stand for the session on the board.
  const picture = item.kind === 'image' || (item.kind === 'video' && item.posterKey !== null);
  const isCover = order?.coverId === item.id;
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
                aria-label={`More for ${name}: edit, move or remove`}
                aria-keyshortcuts="e"
                className="text-muted-foreground"
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Edit, move or remove</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-52 p-1.5">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            {EDIT_CAPTION}…
          </DropdownMenuItem>
          {file && (
            <DropdownMenuItem asChild className="text-popover-foreground">
              <a href={file} target="_blank" rel="noopener">
                <ExternalLink aria-hidden="true" />
                Open the file
              </a>
            </DropdownMenuItem>
          )}
          {order && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!order.canStep(item.id, -1)}
                onSelect={() => order.step(item.id, -1)}
              >
                <ArrowLeft aria-hidden="true" />
                Move earlier
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!order.canStep(item.id, 1)}
                onSelect={() => order.step(item.id, 1)}
              >
                <ArrowRight aria-hidden="true" />
                Move later
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderInput aria-hidden="true" />
                  Move to section
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-48 p-1.5">
                  {elsewhere.map((name) => (
                    <DropdownMenuItem key={name} onSelect={() => order.moveTo(item.id, name)}>
                      {name}
                    </DropdownMenuItem>
                  ))}
                  {here !== null && (
                    <DropdownMenuItem onSelect={() => order.moveTo(item.id, null)}>
                      <span className="text-muted-foreground">No section</span>
                    </DropdownMenuItem>
                  )}
                  {(elsewhere.length > 0 || here !== null) && <DropdownMenuSeparator />}
                  <DropdownMenuItem onSelect={() => setEditing(true)}>
                    A new section…
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {picture && (
                <DropdownMenuItem onSelect={() => order.setCover(isCover ? null : item.id)}>
                  <ImageUp aria-hidden="true" />
                  {isCover ? 'Stop using as the cover' : 'Use as the cover'}
                </DropdownMenuItem>
              )}
            </>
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
