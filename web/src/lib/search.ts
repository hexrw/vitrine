// The board's controls as URL search params, so a view can be bookmarked.
import type { BoardFilters } from './board';

/** The board's sections stacked top to bottom, the status columns side by side, or a table. */
export type BoardLayout = 'board' | 'columns' | 'list';
export type BoardGroup = 'tickets' | 'sessions';

export interface BoardSearch {
  q?: string;
  project?: string;
  evidence?: boolean;
  hidden?: boolean;
  unread?: boolean;
  /** Only sessions waiting for the owner's check. */
  check?: boolean;
  /** Written only when it differs from the owner's default view. */
  layout?: BoardLayout;
  /** Written only when it differs from the owner's default view. */
  group?: BoardGroup;
}

/** How many of the board's filters are on, its search aside: what a phone's one Filters button counts. */
export const boardFiltersOn = (s: BoardSearch): number =>
  [s.project, s.unread, s.evidence, s.check, s.hidden].filter(Boolean).length;

/** Loose input: what a caller may pass before defaults are dropped. */
export interface BoardSearchInput {
  q?: string | undefined;
  project?: string | undefined;
  evidence?: boolean | undefined;
  hidden?: boolean | undefined;
  unread?: boolean | undefined;
  check?: boolean | undefined;
  layout?: BoardLayout | undefined;
  group?: BoardGroup | undefined;
}

/** The view the board opens on: the owner's setting, the board by ticket unless changed. */
export interface BoardView {
  layout: BoardLayout;
  group: BoardGroup;
}

export const DEFAULT_VIEW: BoardView = { layout: 'board', group: 'tickets' };

function text(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

const flag = (value: unknown) => value === true || value === 'true';
export const layoutOf = (v: unknown): BoardLayout | undefined =>
  v === 'board' || v === 'columns' || v === 'list' ? v : undefined;
const groupOf = (v: unknown): BoardGroup | undefined =>
  v === 'tickets' || v === 'sessions' ? v : undefined;

/** Reads the URL's search params; anything unknown or empty is dropped. */
export function parseBoardSearch(raw: Record<string, unknown>): BoardSearch {
  const search: BoardSearch = {};
  const q = text(raw.q);
  const project = text(raw.project);
  if (q) search.q = q;
  if (project) search.project = project;
  if (flag(raw.evidence)) search.evidence = true;
  if (flag(raw.hidden)) search.hidden = true;
  if (flag(raw.unread)) search.unread = true;
  if (flag(raw.check)) search.check = true;
  const layout = layoutOf(raw.layout);
  const group = groupOf(raw.group);
  if (layout) search.layout = layout;
  if (group) search.group = group;
  return search;
}

/** Keeps only the values that differ from the default view. */
export function cleanBoardSearch(
  input: BoardSearchInput,
  view: BoardView = DEFAULT_VIEW,
): BoardSearch {
  const search: BoardSearch = {};
  if (input.q) search.q = input.q;
  if (input.project) search.project = input.project;
  if (input.evidence) search.evidence = true;
  if (input.hidden) search.hidden = true;
  if (input.unread) search.unread = true;
  if (input.check) search.check = true;
  if (input.layout && input.layout !== view.layout) search.layout = input.layout;
  if (input.group && input.group !== view.group) search.group = input.group;
  return search;
}

/** The layout and grouping a search shows, given the owner's default view. */
export function effectiveView(search: BoardSearch, view: BoardView = DEFAULT_VIEW): BoardView {
  return { layout: search.layout ?? view.layout, group: search.group ?? view.group };
}

export function toFilters(search: BoardSearch): BoardFilters {
  return {
    query: search.q ?? '',
    project: search.project ?? null,
    evidenceOnly: search.evidence ?? false,
    showHidden: false,
    // ?hidden, the board's address since before archiving: the Archived view.
    archivedOnly: search.hidden ?? false,
    unreadOnly: search.unread ?? false,
    checkOnly: search.check ?? false,
  };
}

/** The settings' `defaultView` word: a layout ("board", "columns", "list"), "-sessions" after it to group by session. */
export function parseDefaultView(word: string | null | undefined): BoardView {
  const [layout, group] = (word ?? '').split('-');
  return {
    layout: layoutOf(layout) ?? DEFAULT_VIEW.layout,
    group: layoutOf(layout) && group === 'sessions' ? 'sessions' : DEFAULT_VIEW.group,
  };
}

export function defaultViewWord(view: BoardView): string {
  return view.group === 'sessions' ? `${view.layout}-sessions` : view.layout;
}
