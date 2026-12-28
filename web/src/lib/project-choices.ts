// What New session's Project list offers for the search typed: the projects that match, and the ways
// on for a folder no project holds, which stay whatever is typed. A path typed there is taken as it
// is. Drawn by ProjectCombo in features/terminal/new-session-dialog.tsx.
import { matchesWords } from './ticket-search';

export type ProjectRow<P> =
  /** The path typed, as the folder. */
  | { kind: 'use-folder'; path: string }
  /** Every project (the Resume tab). */
  | { kind: 'all' }
  | { kind: 'project'; project: P }
  /** Another folder…: its path typed in the field that shows. */
  | { kind: 'other' }
  /** From GitHub… */
  | { kind: 'github' };

export interface ProjectChoices<P> {
  /** In the list's order; Enter takes the first. */
  rows: ProjectRow<P>[];
  /** Nothing in the list goes by what was typed: said above the ways on. */
  none: boolean;
}

/** The path a search is, when it is one: an absolute path, or one in the home folder. */
export function pathTyped(query: string): string | null {
  const typed = query.trim();
  return typed.startsWith('/') || typed === '~' || typed.startsWith('~/') ? typed : null;
}

export function projectChoices<P>({
  query,
  projects,
  textsOf,
  all,
  other,
  github,
}: {
  query: string;
  projects: readonly P[];
  /** What a project is found by: its name and its folders. */
  textsOf: (project: P) => (string | null | undefined)[];
  /** What each other row is found by; null where it is not offered. */
  all: string | null;
  other: string;
  github: string | null;
}): ProjectChoices<P> {
  const path = pathTyped(query);
  const found: ProjectRow<P>[] = [];
  const rest: ProjectRow<P>[] = [];
  if (all !== null && matchesWords(query, all)) found.push({ kind: 'all' });
  for (const project of projects) {
    if (matchesWords(query, ...textsOf(project))) found.push({ kind: 'project', project });
  }
  (matchesWords(query, other) ? found : rest).push({ kind: 'other' });
  if (github !== null) (matchesWords(query, github) ? found : rest).push({ kind: 'github' });
  return {
    rows: [...(path ? [{ kind: 'use-folder' as const, path }] : []), ...found, ...rest],
    none: !path && found.length === 0,
  };
}
