// What waits on the owner, read for To do and the needs-you panel from the same answers
// (lib/panel.ts), kept up to date by the page's event stream as every answer is.
import { useQuery } from '@tanstack/react-query';
import { useChatRequests } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery, todoQuery } from '@/api/queries';
import { systemRequestsQuery } from '@/api/system';
import type { Waiting } from '@/lib/panel';

export function useWaiting(enabled = true): {
  from: Waiting;
  /** The answers are here: what is listed is what waits. */
  loaded: boolean;
  /** They could not be read; `retry` asks again. */
  failed: boolean;
  retry: () => void;
} {
  const todo = useQuery({ ...todoQuery('open'), enabled });
  const held = useChatRequests(enabled);
  const requests = held.data?.requests ?? [];
  // None from an older server, and none for a page a session opened: neither holds up the rest.
  const system = useQuery({ ...systemRequestsQuery, enabled }).data?.waiting ?? [];
  const asking = new Set([...requests, ...system].map((r) => r.sessionId));
  const sessions = useQuery({
    ...boardQuery,
    select: (board) => board.sessions.filter((s) => asking.has(s.id)),
  }).data;
  const hosted = useQuery({ ...hostedSessionsQuery, enabled });
  // Without the sessions Vitrine runs (they could not be read) the rest is still listed.
  const loaded = todo.data !== undefined && held.data !== undefined && !hosted.isPending;
  return {
    from: {
      dialogs: todo.data?.dialogs ?? [],
      requests,
      sessions: sessions ?? [],
      hosted: hosted.data?.sessions ?? [],
      system,
    },
    loaded,
    failed: !loaded && (todo.isError || held.isError),
    retry: () => {
      void todo.refetch();
      void held.refetch();
    },
  };
}
