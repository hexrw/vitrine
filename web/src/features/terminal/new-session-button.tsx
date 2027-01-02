// A page's own New session button (a ticket's, a work item's): it opens the New session dialog right
// there, on what the page knows (new-session-for.tsx).
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { loadNewSessionDialog } from '@/lazy';
import { NEW_SESSION } from '@/lib/glossary';
import type { NewSessionSeed } from '@/lib/new-session';
import { NewSessionFor } from './new-session-for';

export function NewSessionButton({ seed }: { seed: NewSessionSeed }) {
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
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
        <NewSessionFor
          seed={seed}
          open={open}
          onOpenChange={setOpen}
          returnFocus={() => button.current}
        />
      )}
    </>
  );
}
