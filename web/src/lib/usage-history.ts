// The Usage page's logic over the usage history (GET /api/usage/history): its ranges, the
// comparison with the period before, days or weeks for the chart, what drives cost, and the
// heavy-use mark and notice in words. Plain data only; the words come from glossary-usage.ts.

import { modelName } from '@shared/model-name';
import type {
  SessionSpendResponse,
  SpendDay,
  SpendGroup,
  SpendReason,
  SpendTotals,
  UsageHistoryResponse,
} from '@shared/types';
import { addDays } from './days';
import { USAGE } from './glossary-usage';
import { heavyText } from './heavy-mark';
import { displayTitle } from './names';
import { spanOf } from './usage-range';

export {
  DEFAULT_RANGE,
  isDay,
  MAX_RANGE_DAYS,
  RANGE_KEYS,
  type Range,
  type RangeKey,
  rangeOf,
  spanOf,
} from './usage-range';

/** How a figure moved against the period before. */
export interface Change {
  /** now / before - 1; null when there was nothing before. */
  ratio: number | null;
  direction: 'up' | 'down' | 'same' | 'new';
  text: string;
}

/**
 * The change from `before` to `now`, with a few percent either way read as the same; null when
 * there was nothing in either, as nothing is not worth comparing with nothing.
 */
export function changeOf(now: number, before: number): Change | null {
  if (before <= 0) {
    return now > 0 ? { ratio: null, direction: 'new', text: USAGE.nothingBefore } : null;
  }
  const ratio = now / before - 1;
  if (Math.abs(ratio) < 0.03) return { ratio, direction: 'same', text: USAGE.same };
  const pct = Math.round(Math.abs(ratio) * 100);
  return ratio > 0
    ? {
        ratio,
        direction: 'up',
        text: pct < 1000 ? USAGE.more(pct) : USAGE.times(Math.floor(pct / 100)),
      }
    : { ratio, direction: 'down', text: USAGE.less(pct) };
}

/**
 * What stands for a list of sessions or subagents with none in it. Only a range that reaches back
 * past the days sessions are kept for (`sessions` null) may have lost some to the retention.
 */
export function noRowsText(history: Pick<UsageHistoryResponse, 'sessions'>): string {
  return history.sessions === null ? USAGE.noSessions : USAGE.nothing;
}

/** One bar of the chart: a day, or a week (Monday first) for long ranges. */
export interface Bar {
  key: string;
  /** The first day it covers. */
  from: string;
  to: string;
  total: SpendTotals | null;
  /** The days it covers that had any use. */
  days: SpendDay[];
}

/** Ranges longer than this are shown a week a bar. */
export const WEEKLY_FROM_DAYS = 45;

const weekStart = (day: string): string => {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(day, -((weekday + 6) % 7));
};

/** Every day of the range, quiet ones empty, or its weeks when it is long. */
export function barsOf(days: readonly SpendDay[], from: string, to: string): Bar[] {
  const n = spanOf(from, to);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const bars: Bar[] = [];
  const weekly = n > WEEKLY_FROM_DAYS;
  for (let i = 0; i < n; i++) {
    const day = addDays(from, i);
    const key = weekly ? weekStart(day) : day;
    let bar = bars.at(-1);
    if (!bar || bar.key !== key) {
      bar = { key, from: day, to: day, total: null, days: [] };
      bars.push(bar);
    }
    bar.to = day;
    const d = byDay.get(day);
    if (d) {
      bar.total = add(bar.total, d.total);
      bar.days.push(d);
    }
  }
  return bars;
}

function add(into: SpendTotals | null, from: SpendTotals): SpendTotals {
  if (!into) return { ...from, costs: { ...from.costs } };
  const out = { ...into, costs: { ...into.costs } };
  for (const k of [
    'replies',
    'input',
    'output',
    'cacheRead',
    'cacheWrite5m',
    'cacheWrite1h',
    'cacheRewrite',
    'webSearch',
    'toolCalls',
    'workMs',
    'cost',
    'unpriced',
  ] as const) {
    out[k] += from[k];
  }
  for (const k of Object.keys(out.costs) as (keyof SpendTotals['costs'])[]) {
    out.costs[k] += from.costs[k];
  }
  return out;
}

/** Every token of a total: input, output, cache reads and writes. */
export const allTokens = (s: SpendTotals): number =>
  s.input + s.output + s.cacheRead + s.cacheWrite5m + s.cacheWrite1h;

/** What a total is measured by: its cost at list price, or its tokens when cost is not shown. */
export const measure = (s: SpendTotals, cost: boolean): number => (cost ? s.cost : allTokens(s));

/** $0.42, $12.30, $1,234. */
export function money(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  if (usd >= 1000) return `$${Math.round(usd).toLocaleString('en-US')}`;
  return `$${usd.toFixed(2)}`;
}

/** 1,234 → "1.2 k", 2,500,000 → "2.5 M", 1.2e9 → "1.2 B". */
export function tokensShort(n: number): string {
  if (n >= 1e9) return `${trim(n / 1e9)} B`;
  if (n >= 1e6) return `${trim(n / 1e6)} M`;
  if (n >= 1e3) return `${trim(n / 1e3)} k`;
  return String(Math.round(n));
}
const trim = (x: number) => (x >= 100 ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ''));

/** A figure as the page shows it: money, or tokens when cost is not shown. */
export const figure = (s: SpendTotals, cost: boolean): string =>
  cost ? costWords(s) : USAGE.tokens(tokensShort(allTokens(s)));

/** A cost as the page shows it; "no price known" where the price table knows none of its models. */
export const costWords = (s: Pick<SpendTotals, 'cost' | 'unpriced'>): string =>
  priced(s) ? money(s.cost) : USAGE.noPrice;

/** Whether a cost can be said at all: false where the price table knows none of its models. */
export const priced = (s: Pick<SpendTotals, 'cost' | 'unpriced'>): boolean =>
  s.cost > 0 || s.unpriced === 0;

/** "$42.00 at list price", or that no price is known. */
const atListPrice = (s: SpendTotals): string =>
  priced(s) ? `${costWords(s)} ${USAGE.listPrice}` : costWords(s);

/** The models whose tokens are counted and not priced, by name, the one with the most first. */
export const unpricedModels = (byModel: readonly SpendGroup[]): string[] =>
  byModel
    .filter((g) => g.total.unpriced > 0)
    .sort((a, b) => b.total.unpriced - a.total.unpriced)
    .map((g) => modelName(g.key));

/** One thing cost went on, as a share of the whole. */
export interface Driver {
  key: 'output' | 'cacheWrite' | 'cacheRewrite' | 'cacheRead' | 'input' | 'webSearch' | 'subagents';
  label: string;
  /** Of the cost, 0 to 1. */
  share: number;
  cost: number;
  /** A line under it, when one explains it. */
  note: string | null;
}

/**
 * What the cost went on, most first: output, cache writes (and of them the ones after the cache
 * expired), cache reads, input, web searches; and apart from those, the subagents' part.
 */
export function driversOf(total: SpendTotals, subagentsCost: number): Driver[] {
  if (total.cost <= 0) return [];
  const c = total.costs;
  const parts: Driver[] = [
    { key: 'output', label: USAGE.drivers.output, share: 0, cost: c.output, note: null },
    {
      key: 'cacheWrite',
      label: USAGE.drivers.cacheWrite,
      share: 0,
      cost: c.cacheWrite,
      note:
        c.cacheRewrite > 0
          ? USAGE.drivers.rewriteNote(percentOf(c.cacheRewrite / c.cacheWrite))
          : null,
    },
    { key: 'cacheRead', label: USAGE.drivers.cacheRead, share: 0, cost: c.cacheRead, note: null },
    { key: 'input', label: USAGE.drivers.input, share: 0, cost: c.input, note: null },
    { key: 'webSearch', label: USAGE.drivers.webSearch, share: 0, cost: c.webSearch, note: null },
  ];
  const out = parts
    .filter((p) => p.cost > 0)
    .map((p) => ({ ...p, share: p.cost / total.cost }))
    .sort((a, b) => b.cost - a.cost);
  if (subagentsCost > 0) {
    out.push({
      key: 'subagents',
      label: USAGE.drivers.subagents,
      share: subagentsCost / total.cost,
      cost: subagentsCost,
      note: null,
    });
  }
  return out;
}

/** 0.236 → "24%"; under 1% "<1%". */
export function percentOf(share: number): string {
  if (share > 0 && share < 0.01) return '<1%';
  return `${Math.round(share * 100)}%`;
}

export { heavyLabel, heavyText, heavyTone } from './heavy-mark';

/** One reason in words, for the notice. */
export function reasonWords(r: SpendReason, cost: boolean): string {
  const share = percentOf(r.share ?? 0);
  switch (r.kind) {
    case 'subagent':
      return USAGE.reasons.subagent(r.agentKind ?? 'subagent', r.label ?? null, share);
    case 'rewrite':
      return USAGE.reasons.rewrite(share, tokensShort(r.tokens ?? 0));
    case 'context':
      return USAGE.reasons.context(tokensShort(r.tokens ?? 0));
    case 'loop':
      return USAGE.reasons.loop(r.replies ?? 0, r.toolCalls ?? 0, hoursText(r.workMs ?? 0));
    case 'model':
      return USAGE.reasons.model(share, r.model ?? '');
    case 'output':
      return USAGE.reasons.output(share, tokensShort(r.tokens ?? 0), cost);
  }
}

export function hoursText(ms: number): string {
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  return `${(ms / 3_600_000).toFixed(1).replace(/\.0$/, '')} h`;
}

/** The usage lines of the Activity panel's Context group: so far, and its subagents' part. */
export function usageBrief(
  spend: SessionSpendResponse,
  cost: boolean,
): { items: { label: string; value: string }[]; heavy: string | null } {
  const tokens = tokensShort(allTokens(spend.total));
  const items: { label: string; value: string }[] = [
    {
      label: USAGE.soFar,
      value: cost ? USAGE.soFarValue(atListPrice(spend.total), tokens) : USAGE.tokens(tokens),
    },
  ];
  if (spend.agents.length > 0) {
    const part = cost
      ? costWords({
          cost: spend.total.cost - spend.main.cost,
          unpriced: spend.total.unpriced - spend.main.unpriced,
        })
      : USAGE.tokens(tokensShort(allTokens(spend.total) - allTokens(spend.main)));
    items.push({
      label: USAGE.subagentsPart,
      value: USAGE.subagentsValue(spend.agents.length, part),
    });
  }
  return { items, heavy: spend.heavy ? heavyText(spend.heavy) : null };
}

/** The notice of a flagged session: a headline with the figures, and why, in plain words. */
export interface Notice {
  title: string;
  figures: string;
  reasons: string[];
}

export function noticeOf(spend: SessionSpendResponse, cost: boolean): Notice | null {
  const mark = spend.heavy;
  if (!mark) return null;
  const agent = mark.agentId ? spend.agents.find((a) => a.agentId === mark.agentId) : null;
  const title = agent
    ? USAGE.notice.agentTitle(heavyText(mark), agent.kind)
    : USAGE.notice.title(heavyText(mark));
  const usual = spend.usual;
  const figures = cost
    ? USAGE.notice.figures(
        money(spend.total.cost),
        usual ? money(usual.cost) : null,
        usual ? usual.sessions : 0,
        usual?.of ?? 'all',
      )
    : USAGE.notice.tokenFigures(tokensShort(allTokens(spend.total)));
  const reasons = spend.reasons.slice(0, 3).map((r) => reasonWords(r, cost));
  return { title, figures, reasons };
}

/**
 * How the Usage page names a session in its lists (top sessions, top subagents' sessions): its
 * title, linked to its part of the page; removed for good (the server says so), the glossary's
 * words with its short id and no link, as nothing of it is left to open.
 */
export function usageSessionName(s: Parameters<typeof displayTitle>[0] & { removed?: boolean }): {
  text: string;
  link: boolean;
} {
  if (s.removed) return { text: USAGE.removedSession(s.id.slice(0, 8)), link: false };
  const title = displayTitle(s);
  return { text: title.ticket ? `${title.ticket} ${title.name}` : title.name, link: true };
}
