// Search results: grouped by where they were found, their matches marked, and where each leads.
import type { SearchHit, SearchKind } from '@shared/types';
import { KIND_NAME, KIND_TITLE, RECORD_NAME } from './glossary-search';

export { KIND_TITLE };

/** What one hit is, in small beside its title: a work record by its own kind. */
export const hitKind = (hit: Pick<SearchHit, 'kind' | 'recordKind'>): string =>
  (hit.kind === 'record' && hit.recordKind && RECORD_NAME[hit.recordKind]) || KIND_NAME[hit.kind];

export interface HitPart {
  text: string;
  match: boolean;
}

/** The snippet cut into plain and matched parts; overlapping or stray ranges are tidied. */
export function highlightParts(snippet: string, ranges: readonly [number, number][]): HitPart[] {
  const clean = ranges
    .map(([a, b]) => [Math.max(0, a), Math.min(snippet.length, b)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of clean) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const parts: HitPart[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) parts.push({ text: snippet.slice(at, a), match: false });
    parts.push({ text: snippet.slice(a, b), match: true });
    at = b;
  }
  if (at < snippet.length || parts.length === 0) {
    parts.push({ text: snippet.slice(at), match: false });
  }
  return parts;
}

export interface HitGroup {
  kind: SearchKind;
  title: string;
  hits: SearchHit[];
}

/** Hits by kind: the group holding the best hit first; the server's order inside each. */
export function groupHits(hits: readonly SearchHit[]): HitGroup[] {
  const groups = new Map<SearchKind, SearchHit[]>();
  for (const hit of hits) {
    const list = groups.get(hit.kind);
    if (list) list.push(hit);
    else groups.set(hit.kind, [hit]);
  }
  return [...groups].map(([kind, list]) => ({ kind, title: KIND_TITLE[kind] ?? kind, hits: list }));
}

export type HitTarget =
  | { kind: 'session'; id: string; hash: string | null }
  | { kind: 'workItem'; id: string };

/** Where a hit opens: the session's page at the row holding it, or a work item's page. */
export function hitTarget(hit: SearchHit): HitTarget | null {
  if (hit.kind === 'workItem')
    return hit.workItemId ? { kind: 'workItem', id: hit.workItemId } : null;
  if (!hit.sessionId) return null;
  const at = (hash: string | null) => ({ kind: 'session' as const, id: hit.sessionId ?? '', hash });
  switch (hit.kind) {
    case 'report':
      return at('report');
    case 'item':
    case 'note':
    case 'file':
      return at(hit.itemId !== null ? `item-${hit.itemId}` : null);
    case 'record':
      return at(hit.recordId ? `record-${hit.recordId}` : null);
    default:
      return at(null);
  }
}

export { type FindSearch, parseFindSearch, SEARCH_KINDS } from './route-search';
