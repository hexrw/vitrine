// The palette's lines (features/palette/command-palette.tsx), as plain logic: what Enter and ⌘Enter
// do on the one highlighted, which the foot says. A line is known by its value: `action:` a page or
// an action, `page:` an action of the page behind, `keys:` a shortcut, `search:all` the search page;
// any other is a session, a ticket or a thing found, which has an address of its own.

import type { ProjectRef, Session } from '@shared/types';
import type { MarkOf } from './icons';
import { displayTitle } from './names';
import { sessionMark } from './session-tint';

/**
 * The mark, and so the colour, of a session the board knows, as its card in the Sessions list has
 * it: its own icon, else its project's, else its letter on the colour its id gives. The board names
 * a session's project; `projects` are those the page knows.
 */
export const boardMark = (
  s: Pick<Session, 'id' | 'name' | 'cwd' | 'ticket' | 'icon' | 'project'> & {
    givenTitle?: string | null;
  },
  projects: readonly ProjectRef[],
): MarkOf =>
  sessionMark(
    {
      id: s.id,
      claudeSessionId: s.id,
      icon: s.icon,
      project: projects.find((p) => p.name === s.project) ?? null,
    },
    displayTitle(s).name,
  );

export type PaletteLine = 'opens' | 'runs' | 'key' | 'search';

export function paletteLine(value: string): PaletteLine {
  if (/^(action|page):/.test(value)) return 'runs';
  if (value.startsWith('keys:')) return 'key';
  if (value === 'search:all') return 'search';
  return 'opens';
}

/** Lines shown with nothing typed, after what needs the owner: the sessions used last. */
export const RECENT = 8;

export const PALETTE = {
  recent: 'Recently active',
  /** What the page in view offers, by its name. */
  onPage: (page: string) => `On this page: ${page}`,
  pages: 'Pages and actions',
  found: 'Found in everything',
  keys: 'Keyboard shortcuts',
  /** The foot, by what the highlighted line is. */
  enter: {
    opens: 'opens it',
    runs: 'does it',
    key: 'lists every key',
    search: 'opens the search',
  } satisfies Record<PaletteLine, string>,
  /** What ⌘Enter does, where a line has an address. */
  newTab: 'opens it in a new tab',
  /** At the foot's right end, after the key ?. */
  allKeys: 'every key',
} as const;
