import type { Item } from '@shared/types';
import { type FormEvent, useId, useState } from 'react';
import { usePatchItem } from '@/api/mutations';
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

/** Title, caption and section of one exhibit. */
export function EditItemDialog({ item }: { item: Item }) {
  const [open, setOpen] = useState(false);
  const { sections } = useExhibitContext();
  const patch = usePatchItem(item.sessionId, item.id);
  const id = useId();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const section = field(form, 'section');
    patch.mutate(
      { title: field(form, 'title'), caption: field(form, 'caption'), section: section || null },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) patch.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="quiet" size="xs">
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit the placard</DialogTitle>
          <DialogDescription>
            The words shown with this {KIND_LABEL[item.kind].toLowerCase()}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-title`}>Title</Label>
            <Input
              id={`${id}-title`}
              name="title"
              defaultValue={item.title ?? ''}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-caption`}>Caption</Label>
            <Textarea
              id={`${id}-caption`}
              name="caption"
              rows={3}
              defaultValue={item.caption ?? ''}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-section`}>Section</Label>
            <Input
              id={`${id}-section`}
              name="section"
              list={`${id}-sections`}
              defaultValue={item.section ?? ''}
              autoComplete="off"
              aria-describedby={`${id}-section-hint`}
            />
            <p id={`${id}-section-hint`} className="text-muted-foreground text-sm">
              Exhibits with the same section are shown together under it. A section named Before
              followed by one named After sit side by side.
            </p>
            <datalist id={`${id}-sections`}>
              {sections.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          {patch.isError && (
            <p role="alert" className="text-destructive">
              Could not save: {patch.error.message}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button type="submit" disabled={patch.isPending}>
              {patch.isPending ? 'Saving' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
