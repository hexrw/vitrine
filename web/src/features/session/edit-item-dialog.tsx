import type { Item } from '@shared/types';
import { Pencil } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useDeleteItem, usePatchItem } from '@/api/mutations';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { KIND_LABEL } from '@/lib/kinds';
import { useExhibitContext } from './exhibit-context';

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** Title, caption and section of one exhibit; removing it, after a confirmation. */
export function EditItemDialog({ item }: { item: Item }) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState(item.section ?? '');
  const { sections } = useExhibitContext();
  const patch = usePatchItem(item.sessionId, item.id);
  const id = useId();
  const kind = KIND_LABEL[item.kind].toLowerCase();
  const label = `Edit ${item.title ? `“${item.title}”` : `this ${kind}`}`;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    patch.mutate(
      {
        title: field(form, 'title'),
        caption: field(form, 'caption'),
        section: section.trim() || null,
      },
      { onSuccess: () => setOpen(false) },
    );
  };

  const others = sections.filter((name) => name !== section.trim());

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSection(item.section ?? '');
        else patch.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          title="Edit or remove"
          aria-keyshortcuts="e"
          data-edit-trigger=""
          className="text-muted-foreground"
        >
          <Pencil aria-hidden="true" className="size-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit the placard</DialogTitle>
          <DialogDescription>The words shown with this {kind}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor={`${id}-title`}>Title</Label>
            <Input
              id={`${id}-title`}
              name="title"
              defaultValue={item.title ?? ''}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-caption`}>Caption</Label>
            <Textarea
              id={`${id}-caption`}
              name="caption"
              rows={3}
              defaultValue={item.caption ?? ''}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-section`}>Section</Label>
            <Input
              id={`${id}-section`}
              value={section}
              onChange={(event) => setSection(event.target.value)}
              autoComplete="off"
              aria-describedby={`${id}-section-hint`}
            />
            {others.length > 0 && (
              <ul aria-label="Sections in this session" className="flex flex-wrap gap-1.5">
                {others.map((name) => (
                  <li key={name}>
                    <Button
                      variant="outline"
                      size="xs"
                      className="font-normal"
                      onClick={() => setSection(name)}
                    >
                      {name}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p id={`${id}-section-hint`} className="text-muted-foreground text-xs">
              Exhibits with the same section are shown together under it. A section named Before
              followed by one named After sit side by side.
            </p>
          </div>
          {patch.isError && (
            <p role="alert" className="text-destructive text-sm">
              Could not save: {patch.error.message}
            </p>
          )}
          <DialogFooter className="sm:justify-between">
            <RemoveButton item={item} kind={kind} onRemoved={() => setOpen(false)} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={patch.isPending}>
                {patch.isPending ? 'Saving' : 'Save'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Removing asks once more, naming what goes. */
function RemoveButton({
  item,
  kind,
  onRemoved,
}: {
  item: Item;
  kind: string;
  onRemoved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteItem(item.sessionId, item.id);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) remove.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className="text-destructive hover:text-destructive">
          Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove this {kind}?</AlertDialogTitle>
          <AlertDialogDescription>
            {item.title ? `“${item.title}” is` : 'It is'} removed from this session for good, with
            its stored file.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError && (
          <p role="alert" className="text-destructive text-sm">
            Could not remove it: {remove.error.message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90 dark:text-background"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  setOpen(false);
                  onRemoved();
                },
              })
            }
          >
            {remove.isPending ? 'Removing' : `Remove the ${kind}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
