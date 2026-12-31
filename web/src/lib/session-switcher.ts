// The Sessions list as the owner set it up, in one place for the two that draw it: the column's list
// (features/terminal/terminals-page.tsx) and the header's session switcher
// (features/switcher/switcher-list.tsx). Filtered, ordered and grouped by the same functions, so the
// switcher shows the same rows, groups and order as the column (docs/web.md, "The header").
import type { HostedSession, SessionGroup, TeamBrief } from '@shared/types';
import { TEAM } from './glossary-team';
import { withFolders } from './session-groups';
import {
  filterSessions,
  groupSessions,
  hasFilters,
  type StateKey,
  sortSessions,
  type TerminalGroup,
  type TerminalView,
} from './terminal-list';

/** Where this browser keeps the list's view: its grouping, order, filters and folded groups. */
export const LIST_VIEW_KEY = 'vitrine.terminals.view';

export interface ListSource {
  sessions: readonly HostedSession[];
  view: TerminalView;
  /** The owner's groups inside projects (lib/session-groups.ts); absent from an older server. */
  sessionGroups?: readonly SessionGroup[];
  /** The teams (lib/team.ts); absent where they are off, and from an older server. */
  teams?: readonly TeamBrief[];
  /** The State grouping's headings. */
  stateLabel: Record<StateKey, string>;
  /** The tickets' titles, for the Ticket grouping's headings (ticketTitles). */
  titles?: ReadonlyMap<string, string>;
  now?: number;
}

export interface ListShown {
  /** Every session the filters let through, in the list's order. */
  sorted: HostedSession[];
  groups: TerminalGroup[];
}

/**
 * The list: the sessions the view's filters let through, in its order, under its headings (each
 * team's first, unless the view says otherwise), with the owner's groups inside each project when
 * grouped by project. `query` stands in for the view's own words (the column defers them while they
 * are typed).
 */
export function listShown(src: ListSource, query = src.view.filters.query): ListShown {
  const { view } = src;
  const sorted = sortSessions(
    filterSessions(src.sessions, { ...view.filters, query }, src.now),
    view.order,
    src.now,
  );
  const headings = groupSessions(
    sorted,
    view.group,
    view.order,
    view.collapsed,
    src.stateLabel,
    src.titles,
    src.teams && view.teamsFirst !== false
      ? { teams: src.teams, filtering: hasFilters(view.filters) }
      : undefined,
  );
  const groups =
    view.group === 'project' && src.sessionGroups
      ? withFolders(headings, src.sessionGroups, {
          order: view.order,
          collapsed: view.collapsed,
          filtering: hasFilters(view.filters),
        })
      : headings;
  return { sorted, groups };
}

/**
 * The view the switcher lists by: the column's, with what was typed in the switcher added to the
 * list's own words (each must be found, as in the column's filter), and every group open: a fold
 * is the column's, and a switcher hides nothing it would make you unfold. It lists this computer's
 * sessions, so the column's choice of a computer is not its.
 */
export function switcherView(view: TerminalView, typed: string): TerminalView {
  const query = [view.filters.query, typed]
    .map((w) => w.trim())
    .filter(Boolean)
    .join(' ');
  const { computer: _, ...filters } = view.filters;
  return { ...view, filters: { ...filters, query }, collapsed: [] };
}

export interface SwitcherSection {
  key: string;
  /** The heading; empty when the list is not grouped. */
  label: string;
  sessions: readonly HostedSession[];
}

/**
 * The list's groups as the switcher draws them, top to bottom in the column's order: a heading's
 * rows in none of the owner's groups, then each of its groups as a section of its own named
 * "project · group". Sections left empty are left out.
 */
export function switcherSections(groups: readonly TerminalGroup[]): SwitcherSection[] {
  return groups
    .flatMap((g): SwitcherSection[] => {
      // A project may have the same name: a team says that it is one.
      if (g.team) return [{ key: g.key, label: TEAM.menuFor(g.label), sessions: g.sessions }];
      if (!g.folders) return [{ key: g.key, label: g.label, sessions: g.sessions }];
      return [
        { key: g.key, label: g.label, sessions: g.loose ?? [] },
        ...g.folders.map((f) => ({
          key: f.key,
          label: g.label ? `${g.label} · ${f.name}` : f.name,
          sessions: f.sessions,
        })),
      ];
    })
    .filter((s) => s.sessions.length > 0);
}

/** The switcher's rows in order: what its arrow keys move through. */
export const switcherIds = (sections: readonly SwitcherSection[]): string[] =>
  sections.flatMap((s) => s.sessions.map((x) => x.id));

/** Which session a page shows, from its address: a hosted one's id, or a Claude session's. */
export function sessionOfPath(
  pathname: string,
): { kind: 'hosted'; id: string } | { kind: 'claude'; id: string } | null {
  const hosted = /^\/(?:sessions|terminals)\/([^/?#]+)/.exec(pathname);
  if (hosted?.[1]) return { kind: 'hosted', id: decodeURIComponent(hosted[1]) };
  const claude = /^\/s\/([^/?#]+)/.exec(pathname);
  if (claude?.[1]) return { kind: 'claude', id: decodeURIComponent(claude[1]) };
  return null;
}
