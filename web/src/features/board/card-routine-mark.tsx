// The marks a board card takes from its hosted session: the routine that started it
// (docs/scheduling.md, "Routines") and what it runs in when that is not a terminal (docs/web.md,
// "A session's page by kind"). The board's cards are Claude sessions, so it finds each one's hosted
// session by its Claude session. Its own chunk, with the
// hosted sessions' query, after the board is drawn; the first load stays as it was.
import type { HostedSessionsResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { hostedSessionsQuery } from '@/api/hosted';
import { KindMark } from '@/components/kind-mark';
import { RoutineMark } from '@/components/routine-mark';
import { routineMarksByClaudeSession } from '@/lib/routine-mark';
import { sdkSessionIds } from '@/lib/session-kind';

// A stable select: each card works the map out once per change of the list.
const marksOf = (data: HostedSessionsResponse) => routineMarksByClaudeSession(data.sessions);
const sdkOf = (data: HostedSessionsResponse) => sdkSessionIds(data.sessions);

/** A ticket's card: the first of its sessions a routine started, and whether one has no terminal. */
export default function CardRoutineMark({ sessionIds }: { sessionIds: readonly string[] }) {
  const marks = useQuery({ ...hostedSessionsQuery, retry: false, select: marksOf }).data;
  const routine = sessionIds.map((id) => marks?.get(id)).find((r) => r !== undefined);
  const sdk = useQuery({ ...hostedSessionsQuery, retry: false, select: sdkOf }).data;
  return (
    <>
      {sdk && sessionIds.some((id) => sdk.includes(id)) && (
        <KindMark session={{ backing: 'chat' }} />
      )}
      <RoutineMark routine={routine} />
    </>
  );
}
