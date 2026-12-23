// A work item page's quiet menu: Remove this work item… (docs/data-and-sync.md, "Removed for
// good"). Its confirmation says the sessions stay and that it comes back only when picked again.
import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useRemoveWorkItem } from '@/api/mutations';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { isPairedDevice } from '@/features/remote/caller';
import { REMOVE_FOR_GOOD as W } from '@/lib/glossary';

export function WorkItemMenu({ id, itemKey }: { id: string; itemKey: string }) {
  const [asking, setAsking] = useState(false);
  const remove = useRemoveWorkItem();
  const navigate = useNavigate();
  const go = () =>
    remove.mutate(id, {
      onSuccess: () => {
        toast.success(W.workItemRemoved(itemKey));
        setAsking(false);
        void navigate({ to: '/projects' });
      },
      onError: (error) => toast.error(W.workItemFailed, { description: error.message }),
    });
  // Nothing is removed for good from a paired device (src/server/mac-only.ts).
  if (isPairedDevice()) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More for this work item">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setAsking(true)}>
            <Trash2 aria-hidden="true" />
            {W.workItem}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{W.workItemTitle(itemKey)}</AlertDialogTitle>
            <AlertDialogDescription>{W.workItemBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{W.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                go();
              }}
            >
              {W.workItemConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
