import { CircleDot, Inbox, SearchX } from 'lucide-react';
import { EmptyState, Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { InlineErrorHost } from '@/features/errors/error-host';
import { BOARD_FAILED } from '@/lib/glossary';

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

/** The board's first answer failed: what failed, Try again and the details, in its place. */
export function Unreachable({
  error,
  retrying,
  onRetry,
}: {
  error: Error;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <InlineErrorHost
      error={error}
      title={BOARD_FAILED}
      onTryAgain={onRetry}
      retrying={retrying}
      className="mx-auto mt-6 max-w-xl"
    />
  );
}
