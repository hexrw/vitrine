// A held request's card where a page shows what a session waits on (To do, the Activity panel's
// Waiting group): the card when the server holds the session's PermissionRequest, else what the
// page showed before (the dialog read from the screen, or a word to open the session). The card
// brings the Markdown renderer and every kind of request, so its code is fetched for the first one.
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useChatRequests } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import { latePart } from '@/components/late-part';
import { RowLoading } from '@/features/session/insights/parts';
import { loadRequestCard } from '@/lazy';
import { CARD } from '@/lib/glossary-chat';

const card = latePart(loadRequestCard);

export function HeldRequest({
  sessionId,
  fallback = null,
  className,
}: {
  /** The Claude session. */
  sessionId: string;
  fallback?: ReactNode;
  className?: string;
}) {
  const requests = useChatRequests();
  const request = requests.data?.requests.find((r) => r.sessionId === sessionId);
  // An edit's file is named from its session's folder.
  const cwd = useQuery(hostedSessionsQuery).data?.sessions.find(
    (s) => s.claudeSessionId === sessionId,
  )?.cwd;
  const code = card.usePart(request !== undefined);
  if (!request) return requests.isPending ? null : fallback;
  if (!code) return <RowLoading label={CARD.loading} />;
  return <code.RequestCard request={request} cwd={cwd} className={className} />;
}
