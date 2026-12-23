// The mark on a session's card and row: unread notifications about it in the Inbox, a bell with
// their count, ringing in the warning colour when one is a warning. It loads with the board, so
// it stays this small; its words are in glossary.ts.
import type { SessionInboxMark as Mark, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellRing } from 'lucide-react';
import { boardQuery } from '@/api/queries';
import { inboxMarkLabel } from '@/lib/glossary';
import { cn } from '@/lib/utils';

/** Several sessions' marks as one (a ticket's card). */
export function mergeMarks(sessions: readonly Pick<SessionCard, 'inbox'>[]): Mark | null {
  let unread = 0;
  let warning = false;
  for (const s of sessions) {
    unread += s.inbox?.unread ?? 0;
    warning ||= s.inbox?.warning === true;
  }
  return unread > 0 ? { unread, warning } : null;
}

export function InboxMark({
  mark,
  className,
}: {
  mark: Mark | null | undefined;
  className?: string;
}) {
  if (!mark || mark.unread <= 0) return null;
  const Icon = mark.warning ? BellRing : Bell;
  const label = inboxMarkLabel(mark.unread, mark.warning);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-inbox-mark={mark.warning ? 'warning' : 'unread'}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 font-medium text-xs tabular-nums',
        mark.warning ? 'text-destructive' : 'text-primary',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {mark.unread > 1 && mark.unread}
    </span>
  );
}

/** What the Inbox holds unread about a session the board knows, by its Claude session id. */
export function useSessionInbox(sessionId: string | null | undefined): Mark | null | undefined {
  return useQuery({
    ...boardQuery,
    select: (board) =>
      sessionId ? (board.sessions.find((s) => s.id === sessionId)?.inbox ?? null) : null,
  }).data;
}

/** The mark of a session the board knows, by its Claude session id (a hosted session's row). */
export function SessionInboxMark({
  sessionId,
  className,
}: {
  sessionId: string | null | undefined;
  className?: string;
}) {
  return <InboxMark mark={useSessionInbox(sessionId)} className={className} />;
}
