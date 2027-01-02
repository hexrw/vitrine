// Reads the usage history back (history.ts) and prices it (prices.ts): the Usage page's ranges,
// one session's spending, and the costs the heavy-use rule compares (heavy.ts). Everything is
// added up here from plain rows; the tables are one person's usage, so a year of a busy owner is
// a few tens of thousands of rows.
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type {
  AgentSpend,
  HeavyMark,
  SpendCosts,
  SpendDay,
  SpendGroup,
  SpendPart,
  SpendTotals,
  TopAgent,
  TopSession,
  UsageHistoryResponse,
} from '../shared/types.ts';
import { dayOf, startOfDay } from './calendar.ts';
import type { Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { ALL_SUBAGENTS, MAIN, sessionCutoff, UNKNOWN_KIND } from './history.ts';
import { costOf, modelLabel, PRICES_CHECKED, PRICES_SOURCE } from './prices.ts';
import * as t from './schema.ts';
import { removedKeeps } from './usage.ts';

export const PRICES = { source: PRICES_SOURCE, checked: PRICES_CHECKED };

/** The counters a history or day row holds. */
export interface Counters {
  replies: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRewrite: number;
  webSearch: number;
  toolCalls: number;
  workMs: number;
}

type Priced = Counters & { model: string; rate: string };

const noCosts = (): SpendCosts => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cacheRewrite: 0,
  webSearch: 0,
});

export const noSpendTotals = (): SpendTotals => ({
  replies: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRewrite: 0,
  webSearch: 0,
  toolCalls: 0,
  workMs: 0,
  cost: 0,
  costs: noCosts(),
  unpriced: 0,
});

/** Tokens a row counts (every kind), for the unpriced count and averages. */
export const tokensOf = (c: Counters): number =>
  c.input + c.output + c.cacheRead + c.cacheWrite5m + c.cacheWrite1h;

/** Adds one row to `into`, priced by its model and rate. */
export function addRow(into: SpendTotals, row: Priced): void {
  into.replies += row.replies;
  into.input += row.input;
  into.output += row.output;
  into.cacheRead += row.cacheRead;
  into.cacheWrite5m += row.cacheWrite5m;
  into.cacheWrite1h += row.cacheWrite1h;
  into.cacheRewrite += row.cacheRewrite;
  into.webSearch += row.webSearch;
  into.toolCalls += row.toolCalls;
  into.workMs += row.workMs;
  if (!row.model) return;
  const parts = costOf(row.model, row.rate, row);
  if (!parts) {
    into.unpriced += tokensOf(row);
    return;
  }
  const writes = row.cacheWrite5m + row.cacheWrite1h;
  const writeCost = parts.cacheWrite5m + parts.cacheWrite1h;
  const c = into.costs;
  c.input += parts.input;
  c.output += parts.output;
  c.cacheRead += parts.cacheRead;
  c.cacheWrite += writeCost;
  c.cacheRewrite += writes > 0 ? (writeCost * Math.min(row.cacheRewrite, writes)) / writes : 0;
  c.webSearch += parts.webSearch;
  into.cost += parts.input + parts.output + parts.cacheRead + writeCost + parts.webSearch;
}

/** Adds totals to totals. */
export function addTotals(into: SpendTotals, from: SpendTotals): void {
  for (const key of [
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
    into[key] += from[key];
  }
  for (const key of Object.keys(into.costs) as (keyof SpendCosts)[]) {
    into.costs[key] += from.costs[key];
  }
}

const DAY_MS = 86_400_000;

/** The day `n` days before `day` (local calendar). */
export function daysBefore(day: string, n: number): string {
  const start = startOfDay(day);
  if (start === null) throw new Error(`not a day: ${day}`);
  const d = new Date(start);
  return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime());
}

/** Days from `from` to `to`, both included. */
export function spanDays(from: string, to: string): number {
  const a = startOfDay(from);
  const b = startOfDay(to);
  if (a === null || b === null) return 0;
  return Math.round((b - a) / DAY_MS) + 1;
}

type HistoryRow = typeof t.usageHistory.$inferSelect;
type DailyRow = typeof t.usageDaily.$inferSelect;

function historyRows(db: Db, from: string, to: string, sessionId?: string): HistoryRow[] {
  if (to < from) return [];
  return db
    .select()
    .from(t.usageHistory)
    .where(
      and(
        gte(t.usageHistory.day, from),
        lte(t.usageHistory.day, to),
        sessionId === undefined ? undefined : eq(t.usageHistory.sessionId, sessionId),
      ),
    )
    .all();
}

function dailyRows(db: Db, from: string, to: string): DailyRow[] {
  if (to < from) return [];
  return db
    .select()
    .from(t.usageDaily)
    .where(and(gte(t.usageDaily.day, from), lte(t.usageDaily.day, to)))
    .all();
}

interface AgentRow {
  kind: string | null;
  label: string | null;
  callId: string | null;
  startedAt: number | null;
}

/** The subagents of these sessions, by `${session}\0${agent}`. */
function agentsOf(db: Db, sessionIds: readonly string[]): Map<string, AgentRow> {
  const out = new Map<string, AgentRow>();
  for (let i = 0; i < sessionIds.length; i += 500) {
    for (const a of db
      .select()
      .from(t.usageAgents)
      .where(inArray(t.usageAgents.sessionId, sessionIds.slice(i, i + 500)))
      .all()) {
      out.set(`${a.sessionId}\0${a.agentId}`, a);
    }
  }
  return out;
}

/** The heavy-use marks of these sessions: the highest step of the session or any subagent. */
export function heavyMarks(db: Db, sessionIds: readonly string[] | null): Map<string, HeavyMark> {
  const out = new Map<string, HeavyMark>();
  if (sessionIds !== null && sessionIds.length === 0) return out;
  const rows = db
    .select()
    .from(t.usageFlags)
    .where(sessionIds === null ? undefined : inArray(t.usageFlags.sessionId, [...sessionIds]))
    .all();
  for (const r of rows) {
    const known = out.get(r.sessionId);
    const mark: HeavyMark = { factor: r.factor, step: r.step, agentId: r.agentId || null };
    if (!known || r.step > known.step || (r.step === known.step && r.factor > known.factor)) {
      out.set(r.sessionId, mark);
    }
  }
  return out;
}

/** The kind a history row counts under: '' for the session's own conversation. */
function kindOf(agentId: string, agents: Map<string, AgentRow>, sessionId: string): string {
  if (agentId === MAIN) return '';
  if (agentId === ALL_SUBAGENTS) return UNKNOWN_KIND;
  return agents.get(`${sessionId}\0${agentId}`)?.kind ?? UNKNOWN_KIND;
}

interface Bucket {
  total: SpendTotals;
  sessions: Set<string> | null;
}

const bucket = (map: Map<string, Bucket>, key: string, counted = true): Bucket => {
  let b = map.get(key);
  if (!b) {
    b = { total: noSpendTotals(), sessions: counted ? new Set() : null };
    map.set(key, b);
  }
  return b;
};

const byCost = (a: { total: SpendTotals }, b: { total: SpendTotals }) =>
  b.total.cost - a.total.cost || tokensOf(b.total) - tokensOf(a.total);

function groups(map: Map<string, Bucket>, label: (key: string) => string | null): SpendGroup[] {
  return [...map]
    .map(([key, b]) => ({
      key,
      label: label(key),
      total: b.total,
      sessions: b.sessions ? b.sessions.size : null,
    }))
    .sort(byCost);
}

interface SessionInfo {
  id: string;
  name: string | null;
  cwd: string | null;
  ticket: string | null;
  projectId: string | null;
  startedAt: number | null;
}

function sessionsOf(db: Db, ids: readonly string[]): Map<string, SessionInfo> {
  const out = new Map<string, SessionInfo>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const s of db
      .select({
        id: t.sessions.id,
        name: t.sessions.name,
        cwd: t.sessions.cwd,
        ticket: t.sessions.ticket,
        projectId: t.sessions.projectId,
        startedAt: t.sessions.startedAt,
      })
      .from(t.sessions)
      .where(inArray(t.sessions.id, ids.slice(i, i + 500)))
      .all()) {
      out.set(s.id, s);
    }
  }
  return out;
}

function projectNames(db: Db): Map<string, string> {
  return new Map(
    db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .all()
      .map((p) => [p.id, p.name]),
  );
}

/** The totals and sessions of a range (for the comparison with the period before). */
function rangeTotal(
  db: Db,
  from: string,
  to: string,
  cutoff: string,
): { total: SpendTotals; sessions: number | null } {
  const total = noSpendTotals();
  const sessions = new Set<string>();
  for (const r of historyRows(db, from < cutoff ? cutoff : from, to)) {
    addRow(total, r);
    sessions.add(r.sessionId);
  }
  const old = from < cutoff;
  if (old) {
    const before = daysBefore(cutoff, 1);
    for (const r of dailyRows(db, from, before < to ? before : to)) addRow(total, r);
  }
  return { total, sessions: old ? null : sessions.size };
}

/** What each day of a range cost: the days usageHistory gives, without its other sums. */
export function dayCosts(db: Db, from: string, to: string, now = Date.now()): Map<string, number> {
  const cutoff = sessionCutoff(db, now);
  const days = new Map<string, SpendTotals>();
  const add = (row: HistoryRow | DailyRow) => {
    const total = days.get(row.day) ?? noSpendTotals();
    days.set(row.day, total);
    addRow(total, row);
  };
  for (const row of historyRows(db, from < cutoff ? cutoff : from, to)) add(row);
  if (from < cutoff) {
    const before = daysBefore(cutoff, 1);
    for (const row of dailyRows(db, from, before < to ? before : to)) add(row);
  }
  return new Map([...days].map(([day, total]) => [day, total.cost]));
}

/** Whether the store holds no usage at all, of any day. */
function nothingKept(db: Db): boolean {
  const own = db.select({ day: t.usageHistory.day }).from(t.usageHistory).limit(1).get();
  return !own && !db.select({ day: t.usageDaily.day }).from(t.usageDaily).limit(1).get();
}

/** What a day went to, by key, in each split. */
type DayParts = Record<'project' | 'model' | 'kind', Map<string, SpendPart>>;

const noParts = (): DayParts => ({ project: new Map(), model: new Map(), kind: new Map() });

/** Counts one row's cost and tokens under its project, its model and its kind. */
function addParts(into: DayParts, row: Priced, keys: { project: string; kind: string }): void {
  const tokens = tokensOf(row);
  const priced = noSpendTotals();
  addRow(priced, row);
  if (priced.cost === 0 && tokens === 0) return;
  for (const [split, key] of [
    ['project', keys.project],
    ['model', row.model],
    ['kind', keys.kind],
  ] as const) {
    if (split === 'model' && !key) continue;
    const part = into[split].get(key) ?? { key, cost: 0, tokens: 0 };
    part.cost += priced.cost;
    part.tokens += tokens;
    into[split].set(key, part);
  }
}

const mostFirst = (parts: Map<string, SpendPart>): SpendPart[] =>
  [...parts.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);

/** The most expensive sessions and subagents listed. */
const TOP = 10;

/** What was spent from `from` to `to` (local days, both included), for the Usage page. */
export function usageHistory(
  db: Db,
  from: string,
  to: string,
  now = Date.now(),
): UsageHistoryResponse {
  const cutoff = sessionCutoff(db, now);
  const rows = historyRows(db, from < cutoff ? cutoff : from, to);
  const before = daysBefore(cutoff, 1);
  const old = from < cutoff ? dailyRows(db, from, before < to ? before : to) : [];
  const ids = [...new Set(rows.map((r) => r.sessionId))];
  const info = sessionsOf(db, ids);
  // Sessions removed for good: their kept history counts under the project their record keeps.
  const removed = removedKeeps(
    db,
    ids.filter((id) => !info.has(id)),
  );
  const projectOf = (id: string): string | null =>
    info.get(id)?.projectId ?? removed.get(id)?.projectId ?? null;
  const agents = agentsOf(db, ids);
  const names = projectNames(db);

  const total = noSpendTotals();
  const sessions = new Set<string>();
  const days = new Map<
    string,
    { total: SpendTotals; subagents: SpendTotals; ids: Set<string> | null; parts: DayParts }
  >();
  const dayOfRow = (day: string, counted: boolean) => {
    let d = days.get(day);
    if (!d) {
      d = {
        total: noSpendTotals(),
        subagents: noSpendTotals(),
        ids: counted ? new Set() : null,
        parts: noParts(),
      };
      days.set(day, d);
    }
    return d;
  };
  const projects = new Map<string, Bucket>();
  const models = new Map<string, Bucket>();
  const kinds = new Map<string, Bucket>();
  const perSession = new Map<
    string,
    { total: SpendTotals; subagents: SpendTotals; agents: Set<string> }
  >();
  const perAgent = new Map<string, SpendTotals>();

  for (const r of rows) {
    const project = projectOf(r.sessionId) ?? '';
    const kind = kindOf(r.agentId, agents, r.sessionId);
    addRow(total, r);
    sessions.add(r.sessionId);
    const d = dayOfRow(r.day, true);
    addRow(d.total, r);
    if (kind !== '') addRow(d.subagents, r);
    d.ids?.add(r.sessionId);
    addParts(d.parts, r, { project, kind });
    for (const [map, key] of [
      [projects, project],
      [kinds, kind],
      ...(r.model ? [[models, r.model] as const] : []),
    ] as const) {
      const b = bucket(map, key);
      addRow(b.total, r);
      b.sessions?.add(r.sessionId);
    }
    let s = perSession.get(r.sessionId);
    if (!s) {
      s = { total: noSpendTotals(), subagents: noSpendTotals(), agents: new Set() };
      perSession.set(r.sessionId, s);
    }
    addRow(s.total, r);
    if (r.agentId !== MAIN) {
      addRow(s.subagents, r);
      if (r.agentId !== ALL_SUBAGENTS) {
        s.agents.add(r.agentId);
        const key = `${r.sessionId}\0${r.agentId}`;
        const a = perAgent.get(key) ?? noSpendTotals();
        addRow(a, r);
        perAgent.set(key, a);
      }
    }
  }
  for (const r of old) {
    addRow(total, r);
    const d = dayOfRow(r.day, false);
    addRow(d.total, r);
    if (r.kind !== '') addRow(d.subagents, r);
    addParts(d.parts, r, { project: r.projectId, kind: r.kind });
    for (const [map, key] of [
      [projects, r.projectId],
      [kinds, r.kind],
      ...(r.model ? [[models, r.model] as const] : []),
    ] as const) {
      const b = bucket(map, key);
      addRow(b.total, r);
      b.sessions = null;
    }
  }

  const n = spanDays(from, to);
  const prevTo = daysBefore(from, 1);
  const prevFrom = daysBefore(from, n);
  const previous = rangeTotal(db, prevFrom, prevTo, cutoff);

  const marks = heavyMarks(db, ids);
  const given = givenTitles(db, ids);
  const topSessions: TopSession[] = [...perSession]
    .sort((a, b) => byCost(a[1], b[1]))
    .slice(0, TOP)
    .map(([id, s]) => {
      const i = info.get(id);
      const projectId = projectOf(id);
      return {
        id,
        name: i?.name ?? null,
        givenTitle: given.get(id) ?? null,
        cwd: i?.cwd ?? null,
        ticket: i?.ticket ?? null,
        projectId,
        project: projectId ? (names.get(projectId) ?? null) : null,
        startedAt: i?.startedAt ?? null,
        total: s.total,
        subagents: s.subagents,
        agents: s.agents.size,
        heavy: marks.get(id) ?? null,
        ...(removed.has(id) ? { removed: true } : {}),
      };
    });
  const topAgents: TopAgent[] = [...perAgent]
    .sort((a, b) => b[1].cost - a[1].cost || tokensOf(b[1]) - tokensOf(a[1]))
    .slice(0, TOP)
    .map(([key, totals]) => {
      const [sessionId = '', agentId = ''] = key.split('\0');
      const a = agents.get(key);
      const i = info.get(sessionId);
      return {
        sessionId,
        agentId,
        kind: a?.kind ?? UNKNOWN_KIND,
        label: a?.label ?? null,
        session: {
          name: i?.name ?? null,
          givenTitle: given.get(sessionId) ?? null,
          cwd: i?.cwd ?? null,
          ticket: i?.ticket ?? null,
          ...(removed.has(sessionId) ? { removed: true } : {}),
        },
        total: totals,
      };
    });

  return {
    from,
    to,
    total,
    sessions: old.length > 0 ? null : sessions.size,
    previous: { from: prevFrom, to: prevTo, ...previous },
    days: [...days]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(
        ([day, d]): SpendDay => ({
          day,
          total: d.total,
          subagents: d.subagents,
          sessions: d.ids ? d.ids.size : null,
          parts: {
            project: mostFirst(d.parts.project),
            model: mostFirst(d.parts.model),
            kind: mostFirst(d.parts.kind),
          },
        }),
      ),
    byProject: groups(projects, (key) => (key ? (names.get(key) ?? null) : null)),
    byModel: groups(models, (key) => modelLabel(key)),
    byKind: groups(kinds, () => null),
    topSessions,
    topAgents,
    sessionsFrom: cutoff,
    prices: PRICES,
    now,
    ...(days.size === 0 && nothingKept(db) ? { nothingYet: true } : {}),
  };
}

/** One session's spending, from its history rows. */
export interface SessionSpend {
  total: SpendTotals;
  main: SpendTotals;
  agents: AgentSpend[];
  byModel: SpendGroup[];
  days: SpendDay[];
}

/** A session's history: totals, its own conversation, each subagent, models and days. */
export function readSessionSpend(
  db: Db,
  sessionId: string,
  extra: readonly (Priced & { agentId: string })[] = [],
): SessionSpend {
  // `extra`: what the transcripts hold beyond the history (usage-tail.ts), on no day yet.
  const rows: (Priced & { agentId: string; day: string })[] = [
    ...db.select().from(t.usageHistory).where(eq(t.usageHistory.sessionId, sessionId)).all(),
    ...extra.map((r) => ({ ...r, day: '' })),
  ];
  const agents = agentsOf(db, [sessionId]);
  const flags = db
    .select()
    .from(t.usageFlags)
    .where(eq(t.usageFlags.sessionId, sessionId))
    .orderBy(desc(t.usageFlags.step))
    .all();
  const total = noSpendTotals();
  const main = noSpendTotals();
  const perAgent = new Map<string, SpendTotals>();
  const models = new Map<string, Bucket>();
  const days = new Map<string, { total: SpendTotals; subagents: SpendTotals }>();
  for (const r of rows) {
    addRow(total, r);
    if (r.agentId === MAIN) addRow(main, r);
    else {
      const a = perAgent.get(r.agentId) ?? noSpendTotals();
      addRow(a, r);
      perAgent.set(r.agentId, a);
    }
    if (r.model) addRow(bucket(models, r.model, false).total, r);
    if (r.day) {
      const d = days.get(r.day) ?? { total: noSpendTotals(), subagents: noSpendTotals() };
      addRow(d.total, r);
      if (r.agentId !== MAIN) addRow(d.subagents, r);
      days.set(r.day, d);
    }
  }
  const agentList: AgentSpend[] = [...perAgent]
    .map(([agentId, totals]) => {
      const a = agents.get(`${sessionId}\0${agentId}`);
      const flag = flags.find((f) => f.agentId === agentId);
      return {
        agentId,
        kind: agentId === ALL_SUBAGENTS ? UNKNOWN_KIND : (a?.kind ?? UNKNOWN_KIND),
        label: a?.label ?? null,
        callId: a?.callId ?? null,
        startedAt: a?.startedAt ?? null,
        total: totals,
        heavy: flag ? { factor: flag.factor, step: flag.step, agentId } : null,
      };
    })
    .sort(byCost);
  return {
    total,
    main,
    agents: agentList,
    byModel: groups(models, (key) => modelLabel(key)),
    days: [...days]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, d]) => ({ day, total: d.total, subagents: d.subagents, sessions: 1 })),
  };
}

/**
 * Each session's cost and working time, and each subagent's with its kind, for the heavy-use
 * rule's comparisons: one query over the history rows of these sessions.
 */
export function costsOf(
  db: Db,
  sessionIds: readonly string[],
): {
  sessions: Map<string, { cost: number; workMs: number }>;
  agents: Map<
    string,
    { sessionId: string; agentId: string; kind: string; cost: number; workMs: number }
  >;
} {
  const sessions = new Map<string, { cost: number; workMs: number }>();
  const agents = new Map<
    string,
    { sessionId: string; agentId: string; kind: string; cost: number; workMs: number }
  >();
  if (sessionIds.length === 0) return { sessions, agents };
  const kinds = agentsOf(db, sessionIds);
  for (let i = 0; i < sessionIds.length; i += 500) {
    for (const r of db
      .select()
      .from(t.usageHistory)
      .where(inArray(t.usageHistory.sessionId, sessionIds.slice(i, i + 500)))
      .all()) {
      const one = noSpendTotals();
      addRow(one, r);
      const s = sessions.get(r.sessionId) ?? { cost: 0, workMs: 0 };
      s.cost += one.cost;
      s.workMs += r.workMs;
      sessions.set(r.sessionId, s);
      if (r.agentId === MAIN || r.agentId === ALL_SUBAGENTS) continue;
      const key = `${r.sessionId}\0${r.agentId}`;
      const a = agents.get(key) ?? {
        sessionId: r.sessionId,
        agentId: r.agentId,
        kind: kinds.get(key)?.kind ?? UNKNOWN_KIND,
        cost: 0,
        workMs: 0,
      };
      a.cost += one.cost;
      a.workMs += r.workMs;
      agents.set(key, a);
    }
  }
  return { sessions, agents };
}
