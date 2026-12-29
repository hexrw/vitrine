// The colour of a session's card in the Sessions list, and the mark drawn on it, from one answer, so
// the two always agree: the session's own icon; else its project's, where the owner chose one; else
// its default, the first letter of its title on the colour its id gives (src/shared/icons.ts). The
// card lays that colour thinly over its ground (the `session-card` utility in styles/app.css). It
// says which session this is and never how it is doing: that is the state's mark. Plain data.
import { isIconColor, markLook } from '@shared/icons';
import type { HostedSession, IconChoice, ProjectRef, SessionCard } from '@shared/types';
import { inkOf, type MarkOf, projectMark } from './icons';
import { displayTitle } from './names';

const drawn = (icon: IconChoice | null | undefined): IconChoice | null =>
  icon && isIconColor(icon.color) ? icon : null;

/** What a session's card draws its mark from. `label`: the title it shows. */
export const sessionMark = (
  s: Pick<HostedSession, 'id' | 'claudeSessionId' | 'icon' | 'project'>,
  label: string,
): MarkOf => ({
  icon: drawn(s.icon) ?? drawn(s.project?.icon),
  label,
  seed: s.claudeSessionId ?? s.id,
});

/** The colour a mark is drawn in, as the card's: `var(--icon-<colour>)`. */
export const tintOf = (mark: MarkOf): string =>
  inkOf(markLook(mark.icon, mark.label, mark.seed).color);

/** Marks by id, for what names a session or a project and does not hold it: a notice, a question. */
export interface Marks {
  /** By its Claude session's id; `label` is its name where the board does not hold it. */
  session: (id: string, label: string) => MarkOf;
  /** Null for a project the board does not know. */
  project: (id: string | null | undefined) => MarkOf | null;
}

/** The marks of the board's sessions and projects: the ones their cards in the list draw. */
export function marksOf(sessions: readonly SessionCard[], projects: readonly ProjectRef[]): Marks {
  const cards = new Map(sessions.map((s) => [s.id, s]));
  const refs = new Map(projects.map((p) => [p.id, p]));
  return {
    session: (id, label) => {
      const card = cards.get(id);
      const project = (card?.projectId && refs.get(card.projectId)) || null;
      return sessionMark(
        { id, claudeSessionId: id, icon: card?.icon ?? null, project },
        card ? displayTitle(card).name : label,
      );
    },
    project: (id) => {
      const ref = id ? refs.get(id) : undefined;
      return ref ? projectMark(ref) : null;
    },
  };
}
