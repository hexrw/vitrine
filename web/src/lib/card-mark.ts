// The mark, and so the colour, of a session on a page that knows it from the board (Everything, a
// project, a ticket): the same answer as its card in the Sessions list (lib/session-tint.ts), so a
// session has one colour everywhere. The board names a session's project; the projects carry their
// icons.
import type { ProjectRef, SessionCard } from '@shared/types';
import type { MarkOf } from './icons';
import { displayTitle } from './names';
import { sessionMark } from './session-tint';

/** The projects by the name a session's card gives; of two of one name, the first with an icon. */
export function projectsByName<P extends Pick<ProjectRef, 'name' | 'icon'>>(
  projects: readonly P[],
): ReadonlyMap<string, P> {
  const by = new Map<string, P>();
  for (const p of projects) if (!by.get(p.name)?.icon) by.set(p.name, p);
  return by;
}

/** A session's mark from its card on the board, with its project where that is known. */
export const boardMark = (
  s: Pick<SessionCard, 'id' | 'name' | 'cwd' | 'ticket' | 'icon'> & { givenTitle?: string | null },
  project: ProjectRef | null = null,
): MarkOf =>
  sessionMark(
    { id: s.id, claudeSessionId: s.id, icon: s.icon ?? null, project },
    displayTitle(s).name,
  );
