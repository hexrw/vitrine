// Groups the owner makes inside a project on the Sessions list (folders of sessions): which rows
// each holds as the list shows them (the filters and the order kept), folded or open, what a
// folded one says (how many, whether one needs the owner or works), where keys and a dropped row
// go, and what the menus offer to move rows between them. One level under a project for now; a
// group's `parentId` is kept for nesting later. Plain data in, plain data out.
import type { HostedSession, SessionGroup } from '@shared/types';
import { GROUPS } from './glossary-terminal';
import { type Ordering, stateOf, type TerminalGroup } from './terminal-list';

/** A group's key among the list's folded keys (TerminalView.collapsed). */
export const folderKey = (id: string): string => `g:${id}`;

/** A group as the list shows it under its project. */
export interface SessionFolder {
  id: string;
  /** g:<id>: folded when the view's collapsed keys hold it. */
  key: string;
  name: string;
  /** The rows it shows, in the list's order. */
  sessions: HostedSession[];
  /** Of them, those that need the owner, and those Claude works in. */
  needs: number;
  working: number;
  collapsed: boolean;
}

const byName = (a: SessionGroup, b: SessionGroup) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** A project's groups (top level), in the owner's order, or by name when the list goes by name. */
export function projectGroups(
  groups: readonly SessionGroup[],
  projectKey: string,
  order: Ordering = 'attention',
): SessionGroup[] {
  const mine = groups.filter((g) => g.projectKey === projectKey && !g.parentId);
  return mine.sort(
    order === 'name'
      ? byName
      : (a, b) => a.position - b.position || a.createdAt - b.createdAt || byName(a, b),
  );
}

/**
 * The project headings with their groups: the rows in no group first (`loose`), then each group
 * with its rows. A group with nothing shown is left out while a filter or a search narrows the
 * list, and kept otherwise (just made, it waits for rows). A session counts as in a group only
 * when that group is its project's: one whose project changed shows loose in its new project.
 * A project without groups comes back unchanged, so a list without groups is the list as before.
 */
export function withFolders(
  headings: readonly TerminalGroup[],
  groups: readonly SessionGroup[],
  {
    order,
    collapsed,
    filtering,
  }: { order: Ordering; collapsed: readonly string[]; filtering: boolean },
): TerminalGroup[] {
  const folded = new Set(collapsed);
  return headings.map((heading) => {
    const mine = projectGroups(groups, heading.key, order);
    if (mine.length === 0) return heading;
    const ids = new Set(mine.map((g) => g.id));
    const inside = (s: HostedSession) => (s.groupId && ids.has(s.groupId) ? s.groupId : null);
    const folders = mine.flatMap((g): SessionFolder[] => {
      const sessions = heading.sessions.filter((s) => inside(s) === g.id);
      if (sessions.length === 0 && filtering) return [];
      const key = folderKey(g.id);
      return [
        {
          id: g.id,
          key,
          name: g.name,
          sessions,
          needs: sessions.filter((s) => stateOf(s) === 'needs').length,
          working: sessions.filter((s) => stateOf(s) === 'working').length,
          collapsed: folded.has(key),
        },
      ];
    });
    return { ...heading, loose: heading.sessions.filter((s) => inside(s) === null), folders };
  });
}

/** The keys to unfold so a session's row shows: its heading's, and its group's when it has one. */
export function keysAround(headings: readonly TerminalGroup[], id: string): string[] {
  for (const h of headings) {
    if (!h.sessions.some((s) => s.id === id)) continue;
    const folder = h.folders?.find((f) => f.sessions.some((s) => s.id === id));
    return folder ? [h.key, folder.key] : [h.key];
  }
  return [];
}

/** The innermost key a session sits under: its group's, else its heading's; null when not shown. */
export function innerKey(headings: readonly TerminalGroup[], id: string): string | null {
  return keysAround(headings, id).at(-1) ?? null;
}

// ------------------------------------------------------------------ moving

/** Where a dragged row may land: a group, or its project's rows in no group. */
export type DropPlace = { project: string; group: string | null };

/** The id of a drop place, as the list's drop targets carry it. */
export const placeId = (p: DropPlace): string =>
  p.group ? `group:${p.group}` : `loose:${p.project}`;

/** Where a session sits now on the list; null when it is not under a project heading. */
export function placeOf(headings: readonly TerminalGroup[], id: string): DropPlace | null {
  const h = headings.find((x) => x.sessions.some((s) => s.id === id));
  if (!h) return null;
  const folder = h.folders?.find((f) => f.sessions.some((s) => s.id === id));
  return { project: h.key, group: folder?.id ?? null };
}

/**
 * What dropping `dragged` on `target` (a row's id or a place's id) moves: the rows of the
 * target's project that are not there yet, and the group they go to (null: out of their group).
 * Null when nothing moves: the same place (a drag in the owner's own order reorders instead), or
 * another project's.
 */
export function dropMove(
  headings: readonly TerminalGroup[],
  dragged: readonly string[],
  target: string,
): { group: string | null; sessions: string[] } | null {
  const to = placeOfTarget(headings, target);
  if (!to) return null;
  const sessions = dragged.filter((id) => {
    const from = placeOf(headings, id);
    return from !== null && from.project === to.project && from.group !== to.group;
  });
  return sessions.length > 0 ? { group: to.group, sessions } : null;
}

/** The place a drop target stands for: a place's own id, or the place of the row it is on. */
export function placeOfTarget(
  headings: readonly TerminalGroup[],
  target: string,
): DropPlace | null {
  if (target.startsWith('group:')) {
    const id = target.slice('group:'.length);
    const h = headings.find((x) => x.folders?.some((f) => f.id === id));
    return h ? { project: h.key, group: id } : null;
  }
  if (target.startsWith('loose:')) {
    const project = target.slice('loose:'.length);
    return headings.some((h) => h.key === project) ? { project, group: null } : null;
  }
  return placeOf(headings, target);
}

/** A project's groups in a new order: `id` moved up (-1) or down (1); null at an end. */
export function moveGroup(ids: readonly string[], id: string, by: -1 | 1): string[] | null {
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return next;
}

/** A name for a new group that none of the project's has: "New group", then "New group 2"... */
export function newGroupName(taken: readonly string[]): string {
  const names = new Set(taken.map((n) => n.trim().toLowerCase()));
  const base = GROUPS.newName;
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!names.has(name.toLowerCase())) return name;
  }
}

// ------------------------------------------------------------- the menus

/** What a row's menu (or the menu for several rows chosen) offers to move them between groups. */
export interface GroupChoices {
  /** The list is grouped by project, where groups show: the menus offer moving between them. */
  shown: boolean;
  /** The groups they can go to: their project's, but the one they are all in. */
  to: { id: string; name: string }[];
  /** Whether one of them is in a group: Out of the group is offered. */
  inGroup: boolean;
  /** Why they cannot be moved now (several rows of different projects); null when they can. */
  off: string | null;
}

/**
 * The groups `sessions` can move to: those of their project, when they share one. Grouped other
 * than by project, groups do not show, and the menus leave moving out.
 */
export function groupChoices(
  sessions: readonly Pick<HostedSession, 'groupId'>[],
  projectKeys: readonly string[],
  groups: readonly SessionGroup[],
  byProject: boolean,
): GroupChoices {
  const projects = new Set(projectKeys);
  const project = projects.size === 1 ? [...projects][0] : undefined;
  const mine = project ? projectGroups(groups, project) : [];
  const ids = new Set(mine.map((g) => g.id));
  const current = sessions.map((s) => (s.groupId && ids.has(s.groupId) ? s.groupId : null));
  const same = current.every((g) => g === current[0]);
  return {
    shown: byProject,
    to: mine.filter((g) => !(same && current[0] === g.id)).map((g) => ({ id: g.id, name: g.name })),
    inGroup: current.some((g) => g !== null),
    off: project === undefined ? GROUPS.offProjects : null,
  };
}
