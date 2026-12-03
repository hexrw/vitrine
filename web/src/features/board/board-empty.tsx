import { CircleDot, Inbox, SearchX } from 'lucide-react';
import { ApiError } from '@/api/client';
import { EmptyState, Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';

export function NoSessions() {
  return (
    <EmptyState icon={Inbox} title="No sessions yet">
      <p>Sessions appear here as soon as Claude Code is running on this machine.</p>
      <p>
        To bring in older ones, run <Phrase>vitrine import-history</Phrase>.
      </p>
    </EmptyState>
  );
}

export function NothingNew({ onShowAll }: { onShowAll: () => void }) {
  return (
    <EmptyState
      icon={CircleDot}
      title="Nothing new"
      action={
        <Button variant="outline" size="sm" onClick={onShowAll}>
          Show every session
        </Button>
      }
    >
      <p>You have opened every session since it last changed.</p>
    </EmptyState>
  );
}

export function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      icon={SearchX}
      title="No session matches"
      action={
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear the search and filters
        </Button>
      }
    >
      <p>Nothing on the board fits the search and filters above.</p>
    </EmptyState>
  );
}

export function Unreachable({
  error,
  retrying,
  onRetry,
}: {
  error: Error;
  retrying: boolean;
  onRetry: () => void;
}) {
  const unreachable = error instanceof ApiError && error.unreachable;
  return (
    <EmptyState
      title={unreachable ? 'The Vitrine server did not answer' : 'The board could not be loaded'}
      action={
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Trying again' : 'Try again'}
        </Button>
      }
    >
      {unreachable ? (
        <p>
          Start it with <Phrase>vitrine serve</Phrase>. This page reconnects by itself once it is
          back.
        </p>
      ) : (
        <p>The server said: {error.message}</p>
      )}
    </EmptyState>
  );
}
