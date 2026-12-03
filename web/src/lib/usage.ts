// Token usage as people read it: model names, compact counts, the cache split, roll-up rows.
import type { TokenCounts, UsageRow } from '@shared/types';
import type { SortDir, UsageSort } from './route-search';

const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable', 'mythos'];

/** "claude-opus-5-5" → "Opus 5.5"; "claude-3-5-haiku-20241022" → "Haiku 3.5"; others unchanged. */
export function modelName(model: string): string {
  const [first, ...parts] = model.toLowerCase().split('-');
  if (first !== 'claude') return model;
  const family =
    parts.find((p) => FAMILIES.includes(p)) ?? parts.find((p) => /^[a-z]{3,}$/.test(p));
  if (!family) return model;
  // Version numbers: short digit runs; an eight-digit date is a release stamp, not a version.
  const version = parts.filter((p) => /^\d{1,2}$/.test(p));
  const name = (family[0] ?? '').toUpperCase() + family.slice(1);
  return version.length > 0 ? `${name} ${version.join('.')}` : name;
}

const three = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

/** A token count: in full under 10,000, otherwise to three figures with k, M or B. */
export function tokens(n: number): string {
  if (n < 10_000) return n.toLocaleString('en-US');
  if (n < 1_000_000) return `${three(n / 1000)} k`;
  if (n < 1_000_000_000) return `${three(n / 1_000_000)} M`;
  return `${three(n / 1_000_000_000)} B`;
}

/** Every token sent to the model: fresh input, read from the cache and written to it. */
export const inputTokens = (t: TokenCounts) => t.input + t.cacheRead + t.cacheWrite;

/** The share of the input read from the cache, 0 to 1. */
export function cacheShare(t: TokenCounts): number {
  const total = inputTokens(t);
  return total > 0 ? t.cacheRead / total : 0;
}

/** 0.986 → "98.6%"; whole percentages from 10% up unless the decimal matters. */
export function percent(share: number): string {
  const p = share * 100;
  if (p === 0) return '0%';
  if (p < 10 || (p > 90 && p < 100 && Math.round(p) !== p)) {
    const fixed = p.toFixed(1);
    return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed}%`;
  }
  return `${Math.round(p)}%`;
}

const figure: Record<Exclude<UsageSort, 'name'>, (r: UsageRow) => number> = {
  sessions: (r) => r.sessions,
  work: (r) => r.workMs,
  // An older server sends no agent time: the working time stands in.
  agent: (r) => r.agentMs ?? r.workMs,
  turns: (r) => r.turns,
  prompts: (r) => r.prompts,
  output: (r) => r.total.output,
  input: (r) => inputTokens(r.total),
  cache: (r) => cacheShare(r.total),
};

const nameOf = (r: UsageRow) => (r.label ?? r.key).toLowerCase();

/** Rows sorted by one column; a new list. */
export function sortUsageRows(rows: readonly UsageRow[], by: UsageSort, dir: SortDir): UsageRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  const compare =
    by === 'name'
      ? (a: UsageRow, b: UsageRow) => nameOf(a).localeCompare(nameOf(b))
      : (a: UsageRow, b: UsageRow) => figure[by](a) - figure[by](b);
  return [...rows].sort((a, b) => sign * compare(a, b) || nameOf(a).localeCompare(nameOf(b)));
}

export {
  DEFAULT_USAGE_DAYS,
  parseUsageSearch,
  type SortDir,
  USAGE_DAYS,
  type UsageSearch,
  type UsageSort,
  usageGroup,
  usageRange,
} from './route-search';
