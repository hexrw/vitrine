// Continue in Vitrine as a button: on a session's page and in the chat, in the box's place.
// Disabled where it cannot be pressed now; the line beside it says why (lib/session-can.ts).
import type { Session } from '@shared/types';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { CAN } from '@/lib/glossary-terminal';
import type { SessionCan } from '@/lib/session-can';
import { useContinueHere } from './use-continue-here';

export function ContinueButton({ session, can }: { session: Session; can: SessionCan }) {
  const go = useContinueHere();
  if (!can.continueHere) return null;
  const why = can.continueHere.disabled;
  return (
    <Button
      size="sm"
      // The way on is the filled button only when it can be taken.
      variant={why === null ? 'default' : 'outline'}
      className="shrink-0 pointer-coarse:h-11"
      data-continue-here=""
      disabled={why !== null || go.pending}
      title={why ?? CAN.continueNote}
      onClick={() => go.run(session)}
    >
      {go.pending ? (
        <Spinner aria-hidden="true" className="size-3.5" />
      ) : (
        <History aria-hidden="true" />
      )}
      {CAN.continueHere}
    </Button>
  );
}
