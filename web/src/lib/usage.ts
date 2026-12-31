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

const FAMILY = new RegExp(`(?<![a-z])(?:${FAMILIES.join('|')})(?![a-z])`, 'i');
/** A version's one or two short numbers, "5.6" or "5-6", never the start of a date. */
const VERSION = String.raw`(\d{1,2})(?:[.-](\d{1,2}))?(?!\d)`;
const AFTER = new RegExp(`^[\\s-]*${VERSION}`);
const BEFORE = new RegExp(`(?<!\\d)${VERSION}[\\s-]*$`);

/**
 * A model as a person says it, family and version, from the name Claude Code gives it or from its
 * id: "Opus 5.6 (1M context)", "Claude Opus 5.6" and "us.anthropic.claude-opus-5-6-v1:0" are all
 * "Opus 5.6". One of no family known here keeps its name, without what stands in brackets.
 */
export function shortModelName(name: string): string {
  const plain = name.replace(/\s*[([].*$/, '').trim() || name.trim();
  const found = FAMILY.exec(plain);
  const version =
    found &&
    (AFTER.exec(plain.slice(found.index + found[0].length)) ??
      BEFORE.exec(plain.slice(0, found.index)));
  if (!found || !version) return modelName(plain).replace(/^claude\s+(?=\S)/i, '');
  const family = found[0].charAt(0).toUpperCase() + found[0].slice(1).toLowerCase();
  return `${family} ${[version[1], version[2]].filter(Boolean).join('.')}`;
}

export { tokens } from './format';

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
