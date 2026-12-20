// Tokens and time, per session and rolled up per day, project or work item.
// Everything comes from the per-day tables the indexer fills from the
// transcripts (activity_usage, activity_days); see extract.ts for what is
// counted and how. A session removed for good keeps those rows; its record
// (removed_sessions) says where they count (removedKeeps).
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type {
  ActivityState,
  ModelUsage,
  SessionUsageResponse,
  UsageDay,
  UsageGroupBy,
  UsageRollupResponse,
  UsageRow,
  UsageTime,
  UsageTotals,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';

type UsageRowDb = typeof t.activityUsage.$inferSelect;
type DayRowDb = typeof t.activityDays.$inferSelect;

export const noTokens = (): UsageTotals => ({
  replies: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
});
const noTime = (): UsageTime => ({ workMs: 0, agentMs: 0, activeMs: 0, turns: 0, prompts: 0 });

function addTokens(into: UsageTotals, from: UsageTotals): void {
  into.replies += from.replies;
  into.input += from.input;
  into.output += from.output;
  into.cacheRead += from.cacheRead;
  into.cacheWrite += from.cacheWrite;
}

function addTime(into: UsageTime, from: UsageTime): void {
  into.workMs += from.workMs;
  into.agentMs = (into.agentMs ?? 0) + (from.agentMs ?? 0);
  into.activeMs += from.activeMs;
  into.turns += from.turns;
  into.prompts += from.prompts;
}

/** Tokens per model, most output first. */
function byModel(rows: UsageRowDb[]): ModelUsage[] {
  const models = new Map<string, ModelUsage>();
  for (const r of rows) {
    const m = models.get(r.model) ?? { model: r.model, ...noTokens() };
    addTokens(m, r);
    models.set(r.model, m);
  }
  return [...models.values()].sort((a, b) => b.output - a.output || a.model.localeCompare(b.model));
}

export function sessionUsage(
  db: Db,
  sessionId: string,
  state: ActivityState,
): SessionUsageResponse {
  const usage = db
    .select()
    .from(t.activityUsage)
    .where(eq(t.activityUsage.sessionId, sessionId))
    .all();
  const dayRows = db
    .select()
    .from(t.activityDays)
    .where(eq(t.activityDays.sessionId, sessionId))
    .all();
  const total = noTokens();
  const bySubagents = noTokens();
  const days = new Map<string, UsageDay>();
  const dayOf = (day: string) => {
    let d = days.get(day);
    if (!d) {
      d = { day, ...noTime(), total: noTokens() };
      days.set(day, d);
    }
    return d;
  };
  for (const r of usage) {
    addTokens(total, r);
    if (r.subagent === 1) addTokens(bySubagents, r);
    addTokens(dayOf(r.day).total, r);
  }
  const time = noTime();
  for (const r of dayRows) {
    addTime(time, r);
    addTime(dayOf(r.day), r);
  }
  return {
    sessionId,
    state,
    ...time,
    total,
    bySubagents,
    models: byModel(usage),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    now: Date.now(),
  };
}

/** Where a session removed for good counts on the Usage page, from its record. */
export interface RemovedKeep {
  projectId: string | null;
  workItemId: string | null;
  workItemKey: string | null;
}

/**
 * Of these ids, the sessions removed for good (no session row, a removal record), with where
 * their kept usage counts. A session that came back has a row again and no record.
 */
export function removedKeeps(db: Db, ids: readonly string[]): Map<string, RemovedKeep> {
  const out = new Map<string, RemovedKeep>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const live = new Set(
      db
        .select({ id: t.sessions.id })
        .from(t.sessions)
        .where(inArray(t.sessions.id, part))
        .all()
        .map((s) => s.id),
    );
    const gone = part.filter((id) => !live.has(id));
    if (gone.length === 0) continue;
    for (const r of db
      .select({
        id: t.removedSessions.id,
        projectId: t.removedSessions.projectId,
        workItemId: t.removedSessions.workItemId,
        workItemKey: t.removedSessions.workItemKey,
      })
      .from(t.removedSessions)
      .where(inArray(t.removedSessions.id, gone))
      .all()) {
      out.set(r.id, {
        projectId: r.projectId,
        workItemId: r.workItemId,
        workItemKey: r.workItemKey,
      });
    }
  }
  return out;
}

interface Group {
  label: string | null;
  sessions: Set<string>;
  time: UsageTime;
  usage: UsageRowDb[];
}

/** Rows past which a roll-up is cut when it is asked for a page (`limit`). */
export const USAGE_ROWS_MAX = 500;

export interface UsagePage {
  /** Rows to return; null for all of them. */
  limit: number | null;
  offset: number;
}

/**
 * Usage of every session in a range of days, grouped. Each session counts in
 * exactly one row per day it was active (by day), one row in all (by project
 * and by work item), so rows add up to the total. By work item, a session
 * counts for its main work item only (what its ticket names); sessions with
 * none, and those that only mention work items, count in the 'none' row.
 */
export function usageRollup(
  db: Db,
  from: string,
  to: string,
  by: UsageGroupBy,
  page: UsagePage = { limit: null, offset: 0 },
): UsageRollupResponse {
  const usage = db
    .select()
    .from(t.activityUsage)
    .where(and(gte(t.activityUsage.day, from), lte(t.activityUsage.day, to)))
    .all();
  const dayRows: DayRowDb[] = db
    .select()
    .from(t.activityDays)
    .where(and(gte(t.activityDays.day, from), lte(t.activityDays.day, to)))
    .all();
  const sessionIds = [...new Set([...usage, ...dayRows].map((r) => r.sessionId))];
  const sessions = new Map(
    (sessionIds.length
      ? db
          .select({ id: t.sessions.id, projectId: t.sessions.projectId })
          .from(t.sessions)
          .where(inArray(t.sessions.id, sessionIds))
          .all()
      : []
    ).map((s): [string, string | null] => [s.id, s.projectId]),
  );
  // Sessions removed for good: their kept rows count where their record says.
  const removed = removedKeeps(
    db,
    sessionIds.filter((id) => !sessions.has(id)),
  );
  for (const [id, keep] of removed) sessions.set(id, keep.projectId);
  const projectNames = new Map(
    db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .all()
      .map((p) => [p.id, p.name]),
  );
  /** Each session's main work item, and the keys of those work items. */
  const mainItem = new Map<string, string>();
  const itemKeys = new Map<string, string>();
  if (by === 'workItem' && sessionIds.length) {
    for (const link of db
      .select({
        sessionId: t.sessionWorkItems.sessionId,
        id: t.workItems.id,
        key: t.workItems.key,
      })
      .from(t.sessionWorkItems)
      .innerJoin(t.workItems, eq(t.workItems.id, t.sessionWorkItems.workItemId))
      .where(
        and(inArray(t.sessionWorkItems.sessionId, sessionIds), eq(t.sessionWorkItems.main, true)),
      )
      .all()) {
      mainItem.set(link.sessionId, link.id);
      itemKeys.set(link.id, link.key);
    }
    // A removed session's main work item, by its key now, or as it was when the item went too.
    const items = [...removed.values()].flatMap((k) => (k.workItemId ? [k.workItemId] : []));
    const live = new Map(
      (items.length
        ? db
            .select({ id: t.workItems.id, key: t.workItems.key })
            .from(t.workItems)
            .where(inArray(t.workItems.id, items))
            .all()
        : []
      ).map((w) => [w.id, w.key]),
    );
    for (const [id, keep] of removed) {
      if (!keep.workItemId) continue;
      mainItem.set(id, keep.workItemId);
      const key = live.get(keep.workItemId) ?? keep.workItemKey;
      if (key !== null && !itemKeys.has(keep.workItemId)) itemKeys.set(keep.workItemId, key);
    }
  }
  const keyOf = (sessionId: string, day: string): string => {
    if (by === 'day') return day;
    if (by === 'project') return sessions.get(sessionId) ?? 'none';
    return mainItem.get(sessionId) ?? 'none';
  };
  const labelOf = (key: string): string | null => {
    if (by === 'day' || key === 'none') return null;
    return (by === 'project' ? projectNames.get(key) : itemKeys.get(key)) ?? null;
  };
  const groups = new Map<string, Group>();
  const group = (key: string) => {
    let g = groups.get(key);
    if (!g) {
      g = { label: labelOf(key), sessions: new Set(), time: noTime(), usage: [] };
      groups.set(key, g);
    }
    return g;
  };
  for (const r of usage) {
    const g = group(keyOf(r.sessionId, r.day));
    g.sessions.add(r.sessionId);
    g.usage.push(r);
  }
  for (const r of dayRows) {
    const g = group(keyOf(r.sessionId, r.day));
    g.sessions.add(r.sessionId);
    addTime(g.time, r);
  }
  const toRow = (key: string, g: Group): UsageRow => {
    const total = noTokens();
    for (const r of g.usage) addTokens(total, r);
    return {
      key,
      label: g.label,
      sessions: g.sessions.size,
      ...g.time,
      total,
      models: byModel(g.usage),
    };
  };
  const rows = [...groups].map(([key, g]) => toRow(key, g));
  rows.sort((a, b) =>
    by === 'day'
      ? a.key.localeCompare(b.key)
      : b.total.output - a.total.output || b.workMs - a.workMs || a.key.localeCompare(b.key),
  );
  const all: Group = { label: null, sessions: new Set(sessionIds), time: noTime(), usage };
  for (const r of dayRows) addTime(all.time, r);
  const offset = Math.min(page.offset, rows.length);
  const end = page.limit === null ? rows.length : Math.min(rows.length, offset + page.limit);
  const left = [...rows.slice(0, offset), ...rows.slice(end)];
  let rest: UsageRow | null = null;
  if (left.length > 0) {
    const g: Group = { label: null, sessions: new Set(), time: noTime(), usage: [] };
    for (const row of left) {
      const other = groups.get(row.key);
      if (!other) continue;
      for (const id of other.sessions) g.sessions.add(id);
      addTime(g.time, other.time);
      g.usage.push(...other.usage);
    }
    rest = toRow('rest', g);
  }
  return {
    from,
    to,
    by,
    rows: rows.slice(offset, end),
    total: toRow('total', all),
    rowsTotal: rows.length,
    limit: page.limit,
    offset,
    rest,
    now: Date.now(),
  };
}
