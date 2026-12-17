// The routine mark on a board card (docs/scheduling.md, "Routines"): the board's cards are Claude
// sessions, so it finds each one's hosted session by its Claude session. Its own chunk, with the
// hosted sessions' query, after the board is drawn; the first load stays as it was.
import type { HostedSessionsResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { hostedSessionsQuery } from '@/api/hosted';
import { RoutineMark } from '@/components/routine-mark';
import { routineMarksByClaudeSession } from '@/lib/routine-mark';

// A stable select: each card works the map out once per change of the list.
const marksOf = (data: HostedSessionsResponse) => routineMarksByClaudeSession(data.sessions);

/** A ticket's card: the first of its sessions a routine started. */
export default function CardRoutineMark({ sessionIds }: { sessionIds: readonly string[] }) {
  const marks = useQuery({ ...hostedSessionsQuery, retry: false, select: marksOf }).data;
  const routine = sessionIds.map((id) => marks?.get(id)).find((r) => r !== undefined);
  return <RoutineMark routine={routine} />;
}
