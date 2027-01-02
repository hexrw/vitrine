// The notice strip at the top of a session's page and its terminal: the unread warnings about the
// session in the Inbox. The warnings, and the code that draws them (notices.tsx), are asked for
// only when the session's card says one is there, so a calm session costs nothing.
import { useQuery } from '@tanstack/react-query';
import { Suspense } from 'react';
import { boardQuery } from '@/api/queries';
import { quietLazy } from '@/components/quiet-lazy';

const Notices = quietLazy(() => import('./notices'));

/** The strip for a session the board knows, by its Claude session id; nothing when calm. */
export function NoticeStrip({
  sessionId,
  className,
}: {
  sessionId: string | null | undefined;
  className?: string;
}) {
  const warning = useQuery({
    ...boardQuery,
    select: (board) =>
      sessionId ? board.sessions.find((s) => s.id === sessionId)?.inbox?.warning === true : false,
  }).data;
  if (!sessionId || !warning) return null;
  return (
    <Suspense fallback={null}>
      <Notices sessionId={sessionId} className={className} />
    </Suspense>
  );
}
