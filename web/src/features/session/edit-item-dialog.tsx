import type { Item } from '@shared/types';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { usePatchItem } from '@/api/item-mutations';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { EDIT_CAPTION } from '@/lib/glossary';
import { KIND_LABEL } from '@/lib/kinds';
import { useExhibitContext } from './exhibit-context';

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

const kindOf = (item: Item) => KIND_LABEL[item.kind].toLowerCase();

interface DialogProps {
  item: Item;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes when the dialog closes (the menu that opened it). */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Title, caption and section of one exhibit. */
export function EditItemDialog({ item, open, onOpenChange, onCloseAutoFocus }: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{EDIT_CAPTION}</DialogTitle>
          <DialogDescription>The words shown with this {kindOf(item)}.</DialogDescription>
        </DialogHeader>
        {/* Mounted on each opening, so the fields start from the exhibit as it is now. */}
        <PlacardForm item={item} onSaved={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PlacardForm({ item, onSaved }: { item: Item; onSaved: () => void }) {
  const [section, setSection] = useState(item.section ?? '');
  const { sections } = useExhibitContext();
  const patch = usePatchItem(item.sessionId, item.id);
  const id = useId();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    patch.mutate(
      {
        title: field(form, 'title'),
        caption: field(form, 'caption'),
        section: section.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success('Saved the title and caption');
          onSaved();
        },
        onError: (error) => toastFailure('Could not save the title and caption', error),
      },
    );
  };

  const others = sections.filter((name) => name !== section.trim());

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>Title</Label>
        <Input id={`${id}-title`} name="title" defaultValue={item.title ?? ''} autoComplete="off" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-caption`}>Caption</Label>
        <Textarea id={`${id}-caption`} name="caption" rows={3} defaultValue={item.caption ?? ''} />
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
                  type="button"
                  variant="secondary"
                  size="xs"
                  className="px-2.5 font-normal"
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
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={patch.isPending}>
          {patch.isPending ? 'Saving' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}
