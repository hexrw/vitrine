// Start fresh from the handoff (docs/compaction.md): says what the new session will know of this
// one and what it will not, then starts it and opens it. When it cannot start, the dialog stays with
// why.
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { useStartFresh } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useHosted } from '@/features/chat/cold-confirm';
import { InlineError } from '@/features/errors/error-box';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { FRESH } from '@/lib/glossary-terminal';
import { closeFresh, type FreshTarget, useFresh } from './fresh-store';

const TOAST_MS = 10_000;

export function FreshDialog() {
  const { open, seq, target, from } = useFresh();
  if (!target) return null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeFresh()}>
      <DialogContent
        data-fresh-dialog=""
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (!from?.isConnected) return;
          event.preventDefault();
          from.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{FRESH.title(target.title)}</DialogTitle>
          <DialogDescription>{FRESH.body}</DialogDescription>
        </DialogHeader>
        <FreshForm key={seq} target={target} />
      </DialogContent>
    </Dialog>
  );
}

function FreshForm({ target }: { target: FreshTarget }) {
  const navigate = useNavigate();
  const start = useStartFresh();
  const now = useNow();
  // As the list holds it now: it may write another handoff while the dialog is open.
  const session = useHosted(target.ref) ?? target.session;
  const submit = () => {
    if (start.isPending) return;
    start.mutate(target.ref, {
      onSuccess: (made) => {
        closeFresh(true);
        void navigate({ to: '/sessions/{-$id}', params: { id: made.session.id } });
        toast.success(FRESH.started(target.title), {
          duration: TOAST_MS,
          action: {
            label: FRESH.openBefore,
            onClick: () => void navigate({ to: '/sessions/{-$id}', params: { id: target.ref } }),
          },
        });
      },
    });
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Points
        title={FRESH.knows}
        points={[FRESH.handoff(ago(session.handoffAt ?? now, now)), FRESH.goals]}
      />
      <Points title={FRESH.knowsNot} points={[FRESH.conversation, FRESH.since]} />
      {session.long && session.long.state !== 'paused' && <p className="text-sm">{FRESH.long}</p>}
      {start.error && <InlineError title={FRESH.failed} error={start.error} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => closeFresh()}>
          {FRESH.cancel}
        </Button>
        <Button type="submit" disabled={start.isPending}>
          {FRESH.start}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Points({ title, points }: { title: string; points: readonly string[] }) {
  return (
    <div className="grid gap-1 text-sm">
      <p className="font-semibold">{title}</p>
      <ul className="grid list-disc gap-1 pl-5">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </div>
  );
}
