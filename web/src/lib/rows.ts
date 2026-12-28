// A session page below its overview: one collapsed row per section of evidence,
// per kind of work record and for the activity, and which of them are open.
import { type DecisionGroup, decisionGroups } from '@shared/record-view';
import type { HumanActionRecord, Item, PlanProgress, WorkRecord } from '@shared/types';
import { sectionAnchors, slugify } from './anchors';
import {
  ACTION_ITEMS,
  ACTIVITY,
  FIRST_PROMPT,
  LATEST_REPORT,
  QUESTIONS,
  SESSION_DECISIONS,
  UNSECTIONED,
  YOUR_DECISIONS,
} from './glossary';
import { AT_WIDTH } from './glossary-checks';
import {
  countItems,
  type GroupCount,
  type GroupKey,
  groupCounts,
  groupOf,
  KIND_GROUPS,
} from './kinds';
import { groupSections, isAfter, isBefore, orderItems, widthGroups } from './sections';

export type KindFilter = GroupKey | 'all';

export interface RowPart {
  /** The section's own name; null for the items without one. */
  name: string | null;
  label: string;
  /** Its items the kind filter lets through, in display order. */
  items: Item[];
}

export interface EvidenceRow {
  type: 'evidence';
  /** The row's anchor: the URL fragment that opens it. */
  key: string;
  /** Other fragments that lead to it (the After of a Before and After pair). */
  aliases: string[];
  label: string;
  /** One section, or parts shown side by side: a Before and its After, one shot at each width. */
  parts: RowPart[];
  /** Every item the filter lets through, parts in order. */
  shown: Item[];
  /** How many the filter lets through. */
  count: number;
  /** How many there are, whatever the filter. */
  total: number;
  groups: GroupCount[];
  /** Items added since the owner last opened the page. */
  fresh: number;
  /** The newest item's time. */
  newest: number;
}

/**
 * How records are grouped into rows: goals with their criteria, each other
 * kind alone. What the human did is not here: it shares a row with the
 * owner's decisions (an insight row). Checks are not here either: the
 * Verified block above the rows shows them (lib/verified.ts).
 */
const RECORD_GROUPS: readonly { key: string; kinds: readonly string[]; label: string }[] = [
  { key: 'goal', kinds: ['goal', 'criterion'], label: 'Goal and acceptance criteria' },
  { key: 'questions', kinds: ['question'], label: QUESTIONS },
  { key: 'actions', kinds: ['action'], label: ACTION_ITEMS },
  { key: 'decisions', kinds: ['decision'], label: SESSION_DECISIONS },
  { key: 'untracked', kinds: ['untracked'], label: 'Changes outside version control' },
];

/**
 * Rows read from what Claude Code and git record: the latest report, Claude's
 * own plan, what the owner did, the code changes and the usage. Each loads
 * its data only when opened.
 */
export type InsightKind = 'prompt' | 'report' | 'plan' | 'human' | 'changes' | 'links' | 'usage';

const INSIGHT_LABEL: Record<InsightKind, string> = {
  prompt: FIRST_PROMPT,
  report: LATEST_REPORT,
  plan: 'Plan',
  human: YOUR_DECISIONS,
  changes: 'Changes',
  links: 'Tickets and pull requests',
  usage: 'Usage',
};

export interface InsightRow {
  type: 'insight';
  kind: InsightKind;
  key: string;
  aliases: string[];
  label: string;
  summary: string;
  /** Its one fact in the index beside the story, when the summary does not begin with it. */
  short?: string;
  /** The number beside the label; null when the summary says it. */
  count: number | null;
  attention: boolean;
  /** plan: tasks done of all. */
  progress: PlanProgress | null;
  /** human: what the session recorded the owner did (retracted ones left out). */
  records: HumanActionRecord[];
}

export interface InsightSource {
  summary: string;
  /** Its one fact in the index beside the story; absent: the summary's first (indexFact). */
  short?: string;
  attention?: boolean;
  progress?: PlanProgress | null;
}

export interface InsightSources {
  /** What the session was first asked, in full in its row. */
  prompt?: InsightSource | null;
  report?: InsightSource | null;
  plan?: InsightSource | null;
  /** How many decisions the owner made in Claude Code (the activity counts them). */
  human?: { decisions: number } | null;
  changes?: InsightSource | null;
  /** The session's tickets and pull requests, beyond the overview's line. */
  links?: InsightSource | null;
  usage?: InsightSource | null;
}

export interface RecordRow {
  type: 'records';
  key: string;
  aliases: string[];
  label: string;
  /** In the server's order (kind by kind, each in its own order). */
  records: WorkRecord[];
  count: number;
  /** Where the group stands, in a few words: "1 of 2 criteria met", "2 open". */
  summary: string;
  /** Something here needs the owner: an open question, a failed check, a change still in place. */
  attention: boolean;
}

export interface ActivityRow {
  type: 'activity';
  key: string;
  aliases: string[];
  label: string;
  summary: string;
}

export type SessionRow = EvidenceRow | RecordRow | InsightRow | ActivityRow;

export interface RowSources {
  items: readonly Item[];
  records?: readonly WorkRecord[];
  insights?: InsightSources;
  /** What the transcript shows, summed up; null or absent while there is nothing to show. */
  activity?: { summary: string } | null;
  filter?: KindFilter;
  /** When the owner last opened the page before this visit; null when never. */
  seenAt?: number | null;
}

const shows = (item: Item, filter: KindFilter) => filter === 'all' || groupOf(item.kind) === filter;

function evidenceRow(
  key: string,
  aliases: string[],
  label: string,
  parts: { name: string | null; label: string; items: Item[] }[],
  filter: KindFilter,
  seenAt: number | null,
): EvidenceRow {
  const all = parts.flatMap((p) => p.items);
  const shownParts = parts.map((p) => ({ ...p, items: p.items.filter((i) => shows(i, filter)) }));
  const shown = shownParts.flatMap((p) => p.items);
  return {
    type: 'evidence',
    key,
    aliases,
    label,
    parts: shownParts,
    shown,
    count: shown.length,
    total: all.length,
    groups: groupCounts(countItems(shown)),
    fresh: seenAt === null ? 0 : all.filter((i) => i.createdAt > seenAt).length,
    newest: all.reduce((max, i) => Math.max(max, i.createdAt), 0),
  };
}

function evidenceRows(items: readonly Item[], filter: KindFilter, seenAt: number | null) {
  const sections = groupSections(items);
  const named = sections.some((s) => s.name !== null);
  const rows: EvidenceRow[] = [];
  if (!named) {
    // No sections at all: a row per kind, so a page of shots and links still reads at a glance.
    const unsectioned = sections[0]?.items ?? [];
    const taken = new Set<string>();
    for (const group of KIND_GROUPS) {
      const list = orderItems(unsectioned.filter((i) => groupOf(i.kind) === group.key));
      if (list.length === 0) continue;
      const key = unique(slugify(group.label), taken);
      const aliases = rows.length === 0 ? [sectionAnchors([null])[0] ?? 'section'] : [];
      rows.push(
        evidenceRow(
          key,
          aliases,
          group.label,
          [{ name: null, label: group.label, items: list }],
          filter,
          seenAt,
        ),
      );
    }
    return rows;
  }
  const anchors = sectionAnchors(sections.map((s) => s.name));
  for (let i = 0; i < sections.length; i++) {
    const group = sections[i];
    const next = sections[i + 1];
    const anchor = anchors[i] ?? slugify(group?.name ?? 'section');
    if (!group) continue;
    const label = group.name ?? UNSECTIONED;
    if (next && group.name !== null && isBefore(group.name) && isAfter(next.name)) {
      const nextLabel = next.name ?? UNSECTIONED;
      rows.push(
        evidenceRow(
          anchor,
          [anchors[i + 1] ?? slugify(nextLabel)],
          `${label} and ${nextLabel}`,
          [
            { name: group.name, label, items: group.items },
            { name: next.name, label: nextLabel, items: next.items },
          ],
          filter,
          seenAt,
        ),
      );
      i++;
    } else {
      rows.push(
        evidenceRow(
          anchor,
          [],
          label,
          widthGroups(group.items)?.map((g) => ({
            name: group.name,
            label: AT_WIDTH(g.width),
            items: g.items,
          })) ?? [{ name: group.name, label, items: group.items }],
          filter,
          seenAt,
        ),
      );
    }
  }
  return rows;
}

function unique(base: string, taken: Set<string>): string {
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  taken.add(key);
  return key;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function stateCount(records: readonly WorkRecord[], state: string): number {
  return records.filter((r) => r.state === state).length;
}

/** How many of each group of decisions, in the row's summary. */
const DECISION_COUNT: Record<DecisionGroup, (n: number) => string> = {
  findings: (n) => plural(n, 'finding', 'findings'),
  decisions: (n) => plural(n, 'decision', 'decisions'),
  leftOut: (n) => `${n} left out`,
};

/** "1 of 2 criteria met", those the session dropped left out; null without a criterion. */
export function criteriaMet(records: readonly WorkRecord[]): string | null {
  const criteria = records.filter((r) => r.kind === 'criterion' && r.state !== 'dropped');
  if (criteria.length === 0) return null;
  return `${stateCount(criteria, 'met')} of ${plural(criteria.length, 'criterion', 'criteria')} met`;
}

function summarize(
  key: string,
  list: readonly WorkRecord[],
): { summary: string; attention: boolean } {
  switch (key) {
    case 'goal': {
      const criteria = list.filter((r) => r.kind === 'criterion' && r.state !== 'dropped');
      const met = criteriaMet(list);
      if (met === null) return { summary: plural(list.length, 'goal', 'goals'), attention: false };
      return { summary: met, attention: stateCount(criteria, 'failed') > 0 };
    }
    case 'questions': {
      const open = stateCount(list, 'open');
      return { summary: open > 0 ? `${open} open` : 'All answered', attention: open > 0 };
    }
    case 'actions': {
      const open = stateCount(list, 'open');
      return { summary: open > 0 ? `${open} open` : 'All closed', attention: open > 0 };
    }
    case 'decisions': {
      const reversed = stateCount(list, 'reversed');
      const groups = decisionGroups(list);
      if (groups.some((g) => g.group !== 'decisions')) {
        const parts = groups.map((g) => DECISION_COUNT[g.group](g.records.length));
        if (reversed > 0) parts.push(`${reversed} reversed`);
        return { summary: parts.join(', '), attention: false };
      }
      return {
        summary:
          reversed > 0
            ? `${list.length} made, ${reversed} reversed`
            : plural(list.length, 'decision', 'decisions'),
        attention: false,
      };
    }
    case 'untracked': {
      const open = stateCount(list, 'open');
      return {
        summary: open > 0 ? `${open} still in place` : 'All undone or captured',
        attention: open > 0,
      };
    }
    default:
      return { summary: String(list.length), attention: false };
  }
}

/** "human-action" → "Human action". */
const kindLabel = (kind: string) => {
  const words = kind.replace(/[-_]+/g, ' ').trim();
  return words ? (words[0] ?? '').toUpperCase() + words.slice(1) : 'Records';
};

function recordRows(
  records: readonly WorkRecord[],
): { key: string; label: string; records: WorkRecord[] }[] {
  const groups: { key: string; label: string; records: WorkRecord[] }[] = [];
  const known = new Set([...RECORD_GROUPS.flatMap((g) => g.kinds), 'human', 'verification']);
  for (const group of RECORD_GROUPS) {
    const list = records.filter((r) => group.kinds.includes(r.kind));
    if (list.length > 0) groups.push({ key: group.key, label: group.label, records: list });
  }
  // Kinds added after this UI was written still show, each in a row of its own.
  const others = new Map<string, WorkRecord[]>();
  for (const r of records) {
    const kind = String(r.kind);
    if (known.has(kind)) continue;
    const list = others.get(kind);
    if (list) list.push(r);
    else others.set(kind, [r]);
  }
  for (const [kind, list] of others)
    groups.push({ key: kind, label: kindLabel(kind), records: list });
  return groups;
}

/**
 * The rows under a session's overview, in page order: its evidence (by
 * section; by kind when it has none), then its work records, then its activity.
 * Every row has a unique anchor; a section keeps the anchor it always had.
 */
export function sessionRows({
  items,
  records = [],
  insights = {},
  activity = null,
  filter = 'all',
  seenAt = null,
}: RowSources): SessionRow[] {
  const all = evidenceRows(items, 'all', seenAt);
  const filtered = filter === 'all' ? all : evidenceRows(items, filter, seenAt);
  const rows: SessionRow[] = filtered.filter((r) => r.count > 0);
  const taken = new Set(all.flatMap((r) => [r.key, ...r.aliases]));

  const insight = (kind: InsightKind, source: InsightSource | null | undefined) => {
    if (!source) return;
    rows.push({
      type: 'insight',
      kind,
      key: unique(kind, taken),
      aliases: [],
      label: INSIGHT_LABEL[kind],
      summary: source.summary,
      ...(source.short === undefined ? {} : { short: source.short }),
      count: null,
      attention: source.attention ?? false,
      progress: source.progress ?? null,
      records: [],
    });
  };
  const humanRow = () => {
    const humans = records.filter(
      (r): r is HumanActionRecord => r.kind === 'human' && r.state !== 'retracted',
    );
    const decisions = insights.human?.decisions ?? 0;
    if (humans.length + decisions === 0) return;
    const parts = [
      decisions > 0 ? `${decisions} ${decisions === 1 ? 'decision' : 'decisions'}` : null,
      humans.length > 0 ? `${humans.length} recorded` : null,
    ].filter((p) => p !== null);
    rows.push({
      type: 'insight',
      kind: 'human',
      key: unique('human', taken),
      aliases: [],
      label: INSIGHT_LABEL.human,
      summary: parts.join(', '),
      count: humans.length + decisions,
      attention: false,
      progress: null,
      records: humans,
    });
  };

  insight('prompt', insights.prompt);
  insight('report', insights.report);
  insight('plan', insights.plan);
  let human = false;
  for (const group of recordRows(records)) {
    // The owner's own row comes right after the goal and what was put to them.
    if (!human && group.key !== 'goal' && group.key !== 'questions' && group.key !== 'actions') {
      humanRow();
      human = true;
    }
    const key = unique(slugify(group.key), taken);
    rows.push({
      type: 'records',
      key,
      aliases: [],
      label: group.label,
      records: group.records,
      count: group.records.length,
      ...summarize(group.key, group.records),
    });
  }
  if (!human) humanRow();
  insight('changes', insights.changes);
  insight('links', insights.links);
  insight('usage', insights.usage);
  if (activity) {
    rows.push({
      type: 'activity',
      key: unique('activity', taken),
      aliases: [],
      label: ACTIVITY,
      summary: activity.summary,
    });
  }
  return rows;
}

/**
 * What an entry of the index says of its row: one number, with its word when it has one ("2 prompts",
 * "4 files"). The row's whole line is the entry's tooltip, so a narrow index cuts nothing.
 */
export function indexFact(row: { summary: string; short?: string; count?: number | null }): string {
  if (typeof row.count === 'number') return String(row.count);
  return (
    row.short ??
    /^\d[\d,.]* [^\s\d·,]+/.exec(row.summary)?.[0] ??
    row.summary.split(/ · |, /)[0] ??
    ''
  );
}

/** The row an anchor names, through its aliases too. */
export function rowForAnchor<R extends { key: string; aliases: string[] }>(
  rows: readonly R[],
  anchor: string,
): R | undefined {
  return rows.find((r) => r.key === anchor || r.aliases.includes(anchor));
}

/**
 * The row a link points into, and what to focus inside it: a row's own anchor,
 * or "item-<id>", "record-<id>" or "decision-<id>" for the row that holds it
 * (what search results and the day view link to). Null when nothing holds it.
 */
export function rowForTarget(
  rows: readonly SessionRow[],
  anchor: string,
): { row: SessionRow; focus: string | null } | null {
  const target = /^(item|record|decision)-(.+)$/.exec(anchor);
  if (target) {
    const [, what, id = ''] = target;
    let row: SessionRow | undefined;
    if (what === 'item') {
      row = rows.find(
        (r) =>
          r.type === 'evidence' && r.parts.some((p) => p.items.some((i) => String(i.id) === id)),
      );
    } else if (what === 'record') {
      row = rows.find(
        (r) =>
          (r.type === 'records' && r.records.some((x) => x.id === id)) ||
          (r.type === 'insight' && r.records.some((x) => x.id === id)),
      );
    } else {
      row = rows.find((r) => r.type === 'insight' && r.kind === 'human');
    }
    if (row) return { row, focus: `[data-${what}="${id}"]` };
  }
  const row = rowForAnchor(rows, anchor);
  return row ? { row, focus: null } : null;
}

// ------------------------------------------------------------ remembering

/** What the owner had open on one session's page, and when. */
export interface RowMemory {
  open: string[];
  /** Rows shown as the full grid rather than the strip. */
  grid: string[];
  at: number;
}

export type RowMemories = Record<string, RowMemory>;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** Reads what localStorage holds; anything malformed reads as nothing. */
export function parseRowMemory(raw: string | null): RowMemories {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: RowMemories = {};
  for (const [session, value] of Object.entries(data)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    out[session] = {
      open: strings(v.open),
      grid: strings(v.grid),
      at: typeof v.at === 'number' ? v.at : 0,
    };
  }
  return out;
}

/** Stores one session's rows, keeping the `max` most recently changed sessions. */
export function rememberRows(
  all: RowMemories,
  session: string,
  memory: RowMemory,
  max = 200,
): RowMemories {
  const next: RowMemories = { ...all, [session]: memory };
  const keys = Object.keys(next).sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0));
  for (const key of keys.slice(max)) delete next[key];
  return next;
}

/** The rows open when the page opens: those open last time, plus the one the address names. */
export function rowsOnArrival(
  rows: readonly SessionRow[],
  memory: RowMemory | undefined,
  hash: string,
): string[] {
  const open = (memory?.open ?? []).filter((key) => rows.some((r) => r.key === key));
  const named = hash ? rowForAnchor(rows, hash) : undefined;
  if (named && !open.includes(named.key)) open.push(named.key);
  return open;
}
