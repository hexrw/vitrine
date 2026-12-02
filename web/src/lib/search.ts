// The board's controls as URL search params, so a view can be bookmarked.
import type { BoardFilters } from './board';

export interface BoardSearch {
  q?: string;
  project?: string;
  evidence?: boolean;
  hidden?: boolean;
  /** Board is the default and never written. */
  layout?: 'list';
  /** Sessions is the default and never written. */
  group?: 'tickets';
}

/** Loose input: what a caller may pass before defaults are dropped. */
export interface BoardSearchInput {
  q?: string | undefined;
  project?: string | undefined;
  evidence?: boolean | undefined;
  hidden?: boolean | undefined;
  layout?: 'board' | 'list' | undefined;
  group?: 'sessions' | 'tickets' | undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

const flag = (value: unknown) => value === true || value === 'true';

/** Reads the URL's search params; anything unknown or at its default is dropped. */
export function parseBoardSearch(raw: Record<string, unknown>): BoardSearch {
  return cleanBoardSearch({
    q: text(raw.q),
    project: text(raw.project),
    evidence: flag(raw.evidence),
    hidden: flag(raw.hidden),
    layout: raw.layout === 'list' ? 'list' : undefined,
    group: raw.group === 'tickets' ? 'tickets' : undefined,
  });
}

/** Keeps only the values that differ from the default view. */
export function cleanBoardSearch(input: BoardSearchInput): BoardSearch {
  const search: BoardSearch = {};
  if (input.q) search.q = input.q;
  if (input.project) search.project = input.project;
  if (input.evidence) search.evidence = true;
  if (input.hidden) search.hidden = true;
  if (input.layout === 'list') search.layout = 'list';
  if (input.group === 'tickets') search.group = 'tickets';
  return search;
}

export function toFilters(search: BoardSearch): BoardFilters {
  return {
    query: search.q ?? '',
    project: search.project ?? null,
    evidenceOnly: search.evidence ?? false,
    showHidden: search.hidden ?? false,
  };
}
