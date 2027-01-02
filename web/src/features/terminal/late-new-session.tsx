// The New session dialog on the Sessions page: its code is fetched the first time it opens (or
// once the page rests, lib/warm.ts), since the list is on every page and the dialog is not. Opened
// before that, its frame is there at once and says that it loads.
import type { ComponentProps, ReactNode } from 'react';
import { latePart } from '@/components/late-part';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { loadNewSessionDialog } from '@/lazy';
import { TERMINAL } from '@/lib/glossary-terminal';
import type { NewSessionDialog } from './new-session-dialog';

const dialog = latePart(loadNewSessionDialog);

export function LateNewSession(props: ComponentProps<typeof NewSessionDialog>): ReactNode {
  const code = dialog.usePart(props.open);
  if (code) return <code.NewSessionDialog {...props} />;
  if (!props.open) return null;
  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <DialogContent
        // The dialog itself comes in this one's place: the focus is its to take.
        onCloseAutoFocus={(event) => event.preventDefault()}
        aria-describedby={undefined}
        aria-busy="true"
        className="grouped-float grid gap-3 bg-(--group-ground) sm:top-[12dvh] sm:max-w-[40rem] sm:translate-y-0"
      >
        <DialogHeader>
          <DialogTitle>{TERMINAL.newSession}</DialogTitle>
        </DialogHeader>
        <Skeleton className="h-9" />
        <Skeleton className="h-32" />
      </DialogContent>
    </Dialog>
  );
}
