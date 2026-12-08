// The Skills page's list: which skills show (the filters and the search), in what order, under
// which heading, where the keys go next, and how the view is remembered. Plain data in, plain data
// out; loaded with the Skills page only.
import type { SkillProblem, SkillSource, SkillSourceKind, SkillSummary } from '@shared/types';
import { SOURCE_KIND } from './glossary-skills';

export type SkillOrder = 'name' | 'used' | 'uses' | 'changed';
export const SKILL_ORDERS: readonly SkillOrder[] = ['name', 'used', 'uses', 'changed'];

export type SkillGrouping = 'source' | 'none';
export const SKILL_GROUPINGS: readonly SkillGrouping[] = ['source', 'none'];

export interface SkillFilters {
  /** Source keys (SkillSource.key); none: every source. */
  sources: string[];
  query: string;
  /** Only the skills with a hint. */
  hints: boolean;
  /** Only the skills turned off (their own switch, or their plugin's). */
  off: boolean;
}

export interface SkillView {
  group: SkillGrouping;
  order: SkillOrder;
  filters: SkillFilters;
  /** Group keys the owner folded. */
  collapsed: string[];
}

export const NO_SKILL_FILTERS: SkillFilters = { sources: [], query: '', hints: false, off: false };
export const DEFAULT_SKILL_VIEW: SkillView = {
  group: 'source',
  order: 'name',
  filters: NO_SKILL_FILTERS,
  collapsed: [],
};

// ------------------------------------------------------------------- sources

/** Claude Code's own order: managed, personal, claude.ai, then projects, then plugins. */
const KIND_ORDER: Record<SkillSourceKind, number> = {
  managed: 0,
  personal: 1,
  synced: 2,
  project: 3,
  plugin: 4,
};

/** A source's name: its project's or plugin's, else what its kind is called. */
export const sourceLabel = (source: Pick<SkillSource, 'kind' | 'name'>): string =>
  source.name ?? SOURCE_KIND[source.kind];

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** The sources in Claude Code's order, projects and plugins by name. */
export function orderSources(sources: readonly SkillSource[]): SkillSource[] {
  return [...sources].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byName(sourceLabel(a), sourceLabel(b)),
  );
}

export interface SourceChoice {
  key: string;
  kind: SkillSourceKind;
  label: string;
  /** Skills it holds, filters aside. */
  count: number;
}

/** Every source that holds a skill, with its count, in Claude Code's order. */
export function sourceChoices(
  skills: readonly SkillSummary[],
  sources: readonly SkillSource[],
): SourceChoice[] {
  const counts = new Map<string, number>();
  for (const s of skills) counts.set(s.source, (counts.get(s.source) ?? 0) + 1);
  return orderSources(sources)
    .filter((s) => (counts.get(s.key) ?? 0) > 0)
    .map((s) => ({
      key: s.key,
      kind: s.kind,
      label: sourceLabel(s),
      count: counts.get(s.key) ?? 0,
    }));
}

/** How many skills come from each kind of source, in Claude Code's order; empty kinds left out. */
export function kindCounts(
  skills: readonly SkillSummary[],
  sources: readonly SkillSource[],
): { kind: SkillSourceKind; skills: number; sources: number }[] {
  const kindOf = new Map(sources.map((s) => [s.key, s.kind]));
  const out = new Map<SkillSourceKind, { skills: number; sources: Set<string> }>();
  for (const s of skills) {
    const kind = kindOf.get(s.source);
    if (!kind) continue;
    const entry = out.get(kind) ?? { skills: 0, sources: new Set<string>() };
    entry.skills++;
    entry.sources.add(s.source);
    out.set(kind, entry);
  }
  return [...out.entries()]
    .sort(([a], [b]) => KIND_ORDER[a] - KIND_ORDER[b])
    .map(([kind, e]) => ({ kind, skills: e.skills, sources: e.sources.size }));
}

// ------------------------------------------------------------------- filters

export const hasSkillFilters = (f: SkillFilters): boolean =>
  f.sources.length > 0 || f.query.trim() !== '' || f.hints || f.off;

/** The words typed, lower case. */
export const queryWords = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

/** The words a row is found by without asking the server: its names and descriptions. */
function rowText(s: SkillSummary): string {
  return [s.name, s.invocation, s.description, s.whenToUse, s.fallback]
    .filter((v): v is string => Boolean(v))
    .join('\n')
    .toLowerCase();
}

/**
 * The skills the filters let through, in the given order. A skill matches the query when every
 * word is in its name or description, or when the server found the words in its text
 * (`textHits`, the ids of GET /api/skills/search for the same query; null until it answers).
 */
export function filterSkills(
  skills: readonly SkillSummary[],
  filters: SkillFilters,
  textHits: ReadonlySet<string> | null = null,
): SkillSummary[] {
  const words = queryWords(filters.query);
  const sources = new Set(filters.sources);
  return skills.filter(
    (s) =>
      (sources.size === 0 || sources.has(s.source)) &&
      (!filters.hints || s.problems.length > 0) &&
      (!filters.off || s.off === true) &&
      (words.length === 0 ||
        textHits?.has(s.id) === true ||
        words.every((w) => rowText(s).includes(w))),
  );
}

// --------------------------------------------------------------------- order

const nameOrder = (a: SkillSummary, b: SkillSummary) =>
  byName(a.name, b.name) || byName(a.invocation, b.invocation) || a.id.localeCompare(b.id);

/** Newest first, those without a time last, then by name. */
const newest = (pick: (s: SkillSummary) => number | null) => (a: SkillSummary, b: SkillSummary) =>
  (pick(b) ?? -1) - (pick(a) ?? -1) || nameOrder(a, b);

export function sortSkills(skills: readonly SkillSummary[], order: SkillOrder): SkillSummary[] {
  const compare: Record<SkillOrder, (a: SkillSummary, b: SkillSummary) => number> = {
    name: nameOrder,
    used: newest((s) => s.lastUsedAt),
    uses: (a, b) => b.uses - a.uses || newest((s) => s.lastUsedAt)(a, b),
    changed: newest((s) => s.changedAt),
  };
  return [...skills].sort(compare[order]);
}

// -------------------------------------------------------------------- groups

export interface SkillGroup {
  /** The source's key, or "all" when not grouped. */
  key: string;
  label: string;
  kind: SkillSourceKind | null;
  skills: SkillSummary[];
  /** Skills in it with a hint. */
  hints: number;
  collapsed: boolean;
}

/** The sorted skills under their source's heading, sources in Claude Code's order. */
export function groupSkills(
  sorted: readonly SkillSummary[],
  grouping: SkillGrouping,
  sources: readonly SkillSource[],
  collapsed: readonly string[],
): SkillGroup[] {
  const hints = (list: readonly SkillSummary[]) => list.filter((s) => s.problems.length > 0).length;
  if (grouping === 'none') {
    return sorted.length > 0
      ? [
          {
            key: 'all',
            label: '',
            kind: null,
            skills: [...sorted],
            hints: hints(sorted),
            collapsed: false,
          },
        ]
      : [];
  }
  const folded = new Set(collapsed);
  const bySource = new Map<string, SkillSummary[]>();
  for (const s of sorted) {
    const list = bySource.get(s.source) ?? [];
    list.push(s);
    bySource.set(s.source, list);
  }
  return orderSources(sources).flatMap((source) => {
    const list = bySource.get(source.key);
    if (!list) return [];
    return [
      {
        key: source.key,
        label: sourceLabel(source),
        kind: source.kind,
        skills: list,
        hints: hints(list),
        collapsed: folded.has(source.key),
      },
    ];
  });
}

/** The ids the keys move through: every skill in an open group, top to bottom. */
export const visibleSkillIds = (groups: readonly SkillGroup[]): string[] =>
  groups.flatMap((g) => (g.collapsed ? [] : g.skills.map((s) => s.id)));

/** The id `by` places from `current` in `ids`, wrapping; from outside the list, the first or last. */
export function stepSkill(
  ids: readonly string[],
  current: string | null,
  by: 1 | -1,
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return (by === 1 ? ids[0] : ids[ids.length - 1]) ?? null;
  return ids[(at + by + ids.length) % ids.length] ?? null;
}

// --------------------------------------------------------------------- hints

/** How many skills have a hint, and how many hints there are of each kind. */
export function hintTally(skills: readonly SkillSummary[]): {
  skills: number;
  byKind: Partial<Record<SkillProblem['kind'], number>>;
} {
  const byKind: Partial<Record<SkillProblem['kind'], number>> = {};
  let withHints = 0;
  for (const s of skills) {
    if (s.problems.length > 0) withHints++;
    for (const p of s.problems) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
  }
  return { skills: withHints, byKind };
}

/** The listing's characters per source, largest first: what costs every session the most. */
export function listingBySource(
  skills: readonly SkillSummary[],
  sources: readonly SkillSource[],
): { key: string; label: string; chars: number }[] {
  const label = new Map(sources.map((s) => [s.key, sourceLabel(s)]));
  const kind = new Map(sources.map((s) => [s.key, s.kind]));
  const chars = new Map<string, number>();
  for (const s of skills) {
    if (kind.get(s.source) === 'project' || s.listingChars === 0) continue;
    chars.set(s.source, (chars.get(s.source) ?? 0) + s.listingChars);
  }
  return [...chars.entries()]
    .map(([key, n]) => ({ key, label: label.get(key) ?? key, chars: n }))
    .sort((a, b) => b.chars - a.chars || byName(a.label, b.label));
}

// ------------------------------------------------------------ remembering it

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | undefined =>
  allowed.find((a) => a === v);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The view as stored ("vitrine.skills.view"); anything unknown falls back to the default. */
export function parseSkillView(raw: string | null): SkillView {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  const filters =
    data.filters && typeof data.filters === 'object' && !Array.isArray(data.filters)
      ? (data.filters as Record<string, unknown>)
      : {};
  return {
    group: pick(SKILL_GROUPINGS, data.group) ?? DEFAULT_SKILL_VIEW.group,
    order: pick(SKILL_ORDERS, data.order) ?? DEFAULT_SKILL_VIEW.order,
    filters: {
      sources: strings(filters.sources),
      query: typeof filters.query === 'string' ? filters.query : '',
      hints: filters.hints === true,
      off: filters.off === true,
    },
    collapsed: strings(data.collapsed),
  };
}

export const skillViewWord = (view: SkillView): string => JSON.stringify(view);
