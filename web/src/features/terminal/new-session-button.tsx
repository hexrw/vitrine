// A page's own New session button (a ticket's, a work item's): the New session dialog opens right
// there, on what the page knows, and loads the first time it is wanted (it stays in its own
// chunk). Closed, the page is as it was and its button has the focus; once a session is started,
// or the one already in the ticket's worktree is opened, the Sessions page shows it.
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { loadNewSessionDialog } from '@/lazy';
import { NEW_SESSION } from '@/lib/glossary';
import type { NewSessionSeed } from '@/lib/new-session';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

/** Nothing open on another page: no session, no list filter. */
const NO_CONTEXT = { current: null, filterKeys: [] };

export function NewSessionButton({ seed }: { seed: NewSessionSeed }) {
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const preload = () => void loadNewSessionDialog();
  return (
    <>
      <Button
        ref={button}
        size="sm"
        aria-haspopup="dialog"
        onPointerEnter={preload}
        onFocus={preload}
        onClick={() => {
          setWanted(true);
          setOpen(true);
        }}
      >
        <Plus aria-hidden="true" />
        <span className="max-sm:sr-only">{NEW_SESSION}</span>
      </Button>
      {wanted && (
        <Suspense fallback={null}>
          <NewSessionDialog
            open={open}
            onOpenChange={setOpen}
            seed={seed}
            context={NO_CONTEXT}
            returnFocus={() => button.current}
            onStarted={(session) => {
              setOpen(false);
              void navigate({ to: '/sessions/{-$id}', params: { id: session.id } });
            }}
          />
        </Suspense>
      )}
    </>
  );
}
