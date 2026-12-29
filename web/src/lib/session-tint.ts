// The colour of a session's card in the Sessions list, and the mark drawn on it, from one answer, so
// the two always agree: the session's own icon; else its project's, where the owner chose one; else
// its default, the first letter of its title on the colour its id gives (src/shared/icons.ts). The
// card lays that colour thinly over its ground (the `session-card` utility in styles/app.css). It
// says which session this is and never how it is doing: that is the state's mark. Plain data.
import { isIconColor, markLook } from '@shared/icons';
import type { HostedSession, IconChoice } from '@shared/types';
import { inkOf, type MarkOf } from './icons';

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
