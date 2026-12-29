import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { boardQuery } from '@/api/queries';
import { type Marks, marksOf } from '@/lib/session-tint';

/** The marks of sessions and projects by id, from the board, which every page has read already. */
export function useMarks(): Marks {
  const board = useQuery(boardQuery).data;
  const sessions = board?.sessions;
  const projects = board?.projects;
  return useMemo(() => marksOf(sessions ?? [], projects ?? []), [sessions, projects]);
}
