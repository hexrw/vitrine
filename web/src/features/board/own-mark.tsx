// A session's mark on the pages that know it from the board (Everything, a project, a ticket), from
// the same answer as in the Sessions list (lib/card-mark.ts): its own icon, else its project's, else
// its letter.
import type { ProjectsResponse, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { projectsQuery } from '@/api/queries';
import { IconMark } from '@/components/icon-mark';
import { cardTint } from '@/features/terminal/session-card';
import { boardMark, projectsByName } from '@/lib/card-mark';
import type { MarkOf } from '@/lib/icons';

const byName = (answer: ProjectsResponse) => projectsByName(answer.projects);

/** What gives a session's mark. */
export function useMarks(): (session: SessionCard) => MarkOf {
  const { data } = useQuery({ ...projectsQuery, select: byName });
  return (session) => boardMark(session, (session.project && data?.get(session.project)) || null);
}

/** The drawing alone, in its colour: on a card, or in a row, which are its tile. */
export function OwnMark({ mark, className }: { mark: MarkOf; className: string }) {
  'use no memo';
  return (
    <span
      data-session-icon=""
      style={cardTint(mark)}
      className="grid shrink-0 place-items-center text-(--session-tint)"
    >
      <IconMark {...mark} size="line" className={className} />
    </span>
  );
}
