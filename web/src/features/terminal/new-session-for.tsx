// The New session dialog on a page of its own matter (a ticket's, a work item's, a project's
// tickets): it opens right there, on what the page knows, and loads the first time it is wanted (it
// stays in its own chunk). Closed, the page is as it was and the focus is where it came from; once a
// session is started, or the one already in the ticket's worktree is opened, the Sessions page shows
// it.
import { useNavigate } from '@tanstack/react-router';
import { lazy, type ReactNode, Suspense } from 'react';
import { loadNewSessionDialog } from '@/lazy';
import type { NewSessionSeed } from '@/lib/new-session';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

/** Nothing open on another page: no session, no list filter. */
const NO_CONTEXT = { current: null, filterKeys: [] };

export function NewSessionFor({
  seed,
  open,
  onOpenChange,
  returnFocus,
}: {
  seed: NewSessionSeed;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What has the focus once it is closed. */
  returnFocus: () => HTMLElement | null;
}): ReactNode {
  const navigate = useNavigate();
  return (
    <Suspense fallback={null}>
      <NewSessionDialog
        open={open}
        onOpenChange={onOpenChange}
        seed={seed}
        context={NO_CONTEXT}
        returnFocus={returnFocus}
        onStarted={(session) => {
          onOpenChange(false);
          void navigate({ to: '/sessions/{-$id}', params: { id: session.id } });
        }}
      />
    </Suspense>
  );
}
