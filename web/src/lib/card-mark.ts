// The mark, and so the colour, of a session on a page that knows it from the board (Everything, a
// project, a ticket, To do, the Inbox, the palette): the same answer as its card in the Sessions list
// (lib/session-tint.ts), so a session has one colour everywhere. The board names a session's project;
// the projects carry their icons.
import type { ProjectRef, SessionCard } from '@shared/types';
import { type MarkOf, projectMark } from './icons';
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

/** What the board says of a session that its mark is read from. */
export type BoardSession = Pick<
  SessionCard,
  'id' | 'name' | 'cwd' | 'ticket' | 'icon' | 'project' | 'projectId'
> & { givenTitle?: string | null };

/** A session's mark from its card on the board, with its project where that is known. */
export const boardMark = (s: BoardSession, project: ProjectRef | null = null): MarkOf =>
  sessionMark(
    { id: s.id, claudeSessionId: s.id, icon: s.icon ?? null, project },
    displayTitle(s).name,
  );

/** The marks of what the board holds, by its card, and by id for what only names it: a notice, a question. */
export interface Marks {
  card: (session: BoardSession) => MarkOf;
  /** By its Claude session's id; `label` is its name where the board does not hold it. */
  session: (id: string, label: string) => MarkOf;
  /** Null for a project the board does not know. */
  project: (id: string | null | undefined) => MarkOf | null;
}

/** The marks of the board's sessions and projects: the ones their cards in the list draw. */
export function marksOf(sessions: readonly SessionCard[], projects: readonly ProjectRef[]): Marks {
  const cards = new Map(sessions.map((s) => [s.id, s]));
  const refs = new Map(projects.map((p) => [p.id, p]));
  const names = projectsByName(projects);
  const card = (s: BoardSession): MarkOf =>
    boardMark(
      s,
      (s.projectId && refs.get(s.projectId)) || (s.project && names.get(s.project)) || null,
    );
  return {
    card,
    session: (id, label) => {
      const known = cards.get(id);
      return known
        ? card(known)
        : sessionMark({ id, claudeSessionId: id, icon: null, project: null }, label);
    },
    project: (id) => {
      const ref = id ? refs.get(id) : undefined;
      return ref ? projectMark(ref) : null;
    },
  };
}
