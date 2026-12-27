// Rewind to before this and Restore files (docs/sessions.md), each asked once more: a rewind changes what
// the session goes on from, and Claude Code's own menu takes over the terminal. Cancel has the
// focus. When it cannot be done the dialog stays, with why.
import type { HostedRewindResponse, HostedSession } from '@shared/types';
import { type ReactNode, useRef } from 'react';
import { useRestoreFiles, useRewindHosted } from '@/api/hosted';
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
import { Spinner } from '@/components/ui/spinner';
import { useColdRule, useHosted } from '@/features/chat/cold-confirm';
import { InlineError } from '@/features/errors/error-box';
import { useNow } from '@/hooks/use-now';
import { type BranchPoint, rewindCost } from '@/lib/branch';
import { REWIND } from '@/lib/glossary-terminal';

export function RewindDialog({
  session: given,
  point,
  onClose,
  onDone,
}: {
  session: HostedSession;
  /** The prompt: the session goes on from just before it. */
  point: BranchPoint;
  onClose: () => void;
  onDone: (done: HostedRewindResponse) => void;
}) {
  const rewind = useRewindHosted();
  const rule = useColdRule();
  const now = useNow();
  const session = useHosted(given.id) ?? given;
  const cost = rewindCost(session, now, rule);
  return (
    <Ask
      name="rewind"
      title={REWIND.title}
      body={REWIND.body(point.words)}
      go={REWIND.go}
      pending={rewind.isPending}
      onClose={onClose}
      onGo={(close) =>
        rewind.mutate(
          { id: session.id, at: point.at },
          {
            onSuccess: (done) => {
              close();
              onDone(done);
            },
          },
        )
      }
    >
      {cost && (
        <p data-rewind-cost="" className="text-muted-foreground text-sm">
          {cost}
        </p>
      )}
      {rewind.error && <InlineError error={rewind.error} title={REWIND.failed} />}
    </Ask>
  );
}

export function RestoreDialog({
  session,
  onClose,
  onDone,
}: {
  session: HostedSession;
  onClose: () => void;
  onDone: () => void;
}) {
  const restore = useRestoreFiles();
  return (
    <Ask
      name="restore"
      title={REWIND.restoreTitle}
      body={REWIND.restoreBody}
      go={REWIND.restoreGo}
      pending={restore.isPending}
      onClose={onClose}
      onGo={(close) =>
        restore.mutate(session.id, {
          onSuccess: () => {
            close();
            onDone();
          },
        })
      }
    >
      {restore.error && <InlineError error={restore.error} title={REWIND.restoreFailed} />}
    </Ask>
  );
}

function Ask({
  name,
  title,
  body,
  go,
  pending,
  onClose,
  onGo,
  children,
}: {
  name: string;
  title: string;
  body: string;
  go: string;
  pending: boolean;
  onClose: () => void;
  onGo: (close: () => void) => void;
  children: ReactNode;
}) {
  // Done: the focus goes on to the box or the terminal, not back to the message.
  const done = useRef(false);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogContent
        data-rewind-dialog={name}
        onCloseAutoFocus={(event) => {
          if (done.current) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className="pointer-coarse:h-11">
            {REWIND.cancel}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            className="pointer-coarse:h-11"
            onClick={(event) => {
              // Open until it is done, or says why it is not.
              event.preventDefault();
              onGo(() => {
                done.current = true;
                onClose();
              });
            }}
          >
            {pending && <Spinner aria-hidden="true" />}
            {go}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
