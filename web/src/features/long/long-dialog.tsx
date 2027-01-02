// Make long-living (docs/long-living.md): what it does, and what the session is for, which is the
// first line of its charter. One that was long-living before gets its memory back as it was.
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { longQuery, useLongWrite } from '@/api/long';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InlineError } from '@/features/errors/error-box';
import { modEnter } from '@/lib/composing';
import { LONG } from '@/lib/glossary-terminal';
import { closeLong, type LongTarget, useLong } from './long-store';

export function LongDialog() {
  const { open, seq, target, from } = useLong();
  if (!target) return null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeLong()}>
      <DialogContent
        data-long-dialog=""
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (!from?.isConnected) return;
          event.preventDefault();
          from.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{LONG.title(target.title)}</DialogTitle>
          <DialogDescription>{LONG.about}</DialogDescription>
        </DialogHeader>
        <LongForm key={seq} target={target} />
      </DialogContent>
    </Dialog>
  );
}

function LongForm({ target }: { target: LongTarget }) {
  const id = useId();
  const write = useLongWrite();
  const known = useQuery(longQuery(target.ref)).data?.memory?.charter.purpose?.text;
  const [purpose, setPurpose] = useState('');
  const submit = () => {
    if (write.isPending) return;
    write.mutate(
      { id: target.ref, write: { to: 'mode', body: { mode: 'long', purpose: purpose.trim() } } },
      {
        onSuccess: () => {
          closeLong();
          toast.success(LONG.made(target.title));
        },
      },
    );
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {known ? (
        <p className="text-sm">{LONG.before(known)}</p>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor={id}>{LONG.purpose}</Label>
          <Textarea
            id={id}
            value={purpose}
            rows={3}
            placeholder={LONG.purposeAbout}
            onChange={(event) => setPurpose(event.target.value)}
            onKeyDown={(event) => {
              if (!modEnter(event.nativeEvent)) return;
              event.preventDefault();
              submit();
            }}
          />
        </div>
      )}
      {write.error && <InlineError title={LONG.failed} error={write.error} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => closeLong()}>
          {LONG.cancel}
        </Button>
        <Button type="submit" disabled={write.isPending}>
          {LONG.makeButton}
        </Button>
      </DialogFooter>
    </form>
  );
}
