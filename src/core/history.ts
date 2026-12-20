// The usage history: what each session and each of its subagents spent, per local day, model and
// rate, kept in tables of its own (usage_history, usage_agents) so it outlives the transcripts it
// was read from, and added up per day (usage_daily), kept after the per-session rows go.
//
// Filled by the indexer: each piece of a transcript it reads adds its SpendDelta (extract.ts) in
// the same transaction as the rest of the activity, so a piece counts once or not at all, and a
// transcript read again from the start (a parser bump, a file replaced) first takes the session's
// rows away. A session whose transcript is gone keeps its rows: there is nothing to read again.
// The day totals of the days a write touched are worked out again from the per-session rows.
//
// Tokens only: prices.ts prices them as they are read, so a corrected price table reprices all of
// history. What is not known: see docs/usage.md.
import { readFileSync } from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { dayOf } from './calendar.ts';
import { atomic, type Db } from './db.ts';
import type { SpendDelta } from './extract.ts';
import { clip, redact } from './redact.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';

/** Per-session rows are kept this many days unless the setting says otherwise. */
export const SESSION_KEEP_DAYS = 365;

/** The agent id of a session's own conversation, and of an older build's subagents together. */
export const MAIN = '';
export const ALL_SUBAGENTS = '*';

/** The kind a subagent is counted under when its kind is not known. */
export const UNKNOWN_KIND = 'subagent';

const DAY_MS = 86_400_000;

/** The first day whose per-session rows are kept (`usageSessionKeepDays`). */
export function sessionCutoff(db: Db, now = Date.now()): string {
  const days = getSettings(db).usageSessionKeepDays ?? SESSION_KEEP_DAYS;
  return dayOf(now - days * DAY_MS);
}

// The cutoff is read from the settings at most once a minute: the indexer stores pieces often.
let cutoffCache: { db: Db; at: number; value: string } | null = null;
function cachedCutoff(db: Db, now: number): string {
  if (cutoffCache?.db !== db || now - cutoffCache.at > 60_000) {
    cutoffCache = { db, at: now, value: sessionCutoff(db, now) };
  }
  return cutoffCache.value;
}

/** Forgets the cached cutoff (a setting changed; tests). */
export function forgetCutoff(): void {
  cutoffCache = null;
}

/**
 * Adds one transcript's spending to the session's history (inside the caller's transaction) and
 * returns the days it touched. Days before the cutoff are left out: their per-session rows are
 * gone and their day totals stay as they were.
 */
export function storeSpend(
  db: Db,
  sessionId: string,
  agentId: string | null,
  spend: ReadonlyMap<string, SpendDelta>,
  now = Date.now(),
): string[] {
  if (spend.size === 0) return [];
  const cutoff = cachedCutoff(db, now);
  const days = new Set<string>();
  for (const [key, s] of spend) {
    const [day = '', model = '', rate = ''] = key.split('\0');
    if (day < cutoff) continue;
    if (Object.values(s).every((n) => n === 0)) continue;
    days.add(day);
    const h = t.usageHistory;
    db.insert(h)
      .values({ sessionId, agentId: agentId ?? MAIN, day, model, rate, ...s })
      .onConflictDoUpdate({
        target: [h.sessionId, h.agentId, h.day, h.model, h.rate],
        set: {
          replies: sql`${h.replies} + ${s.replies}`,
          input: sql`${h.input} + ${s.input}`,
          output: sql`${h.output} + ${s.output}`,
          cacheRead: sql`${h.cacheRead} + ${s.cacheRead}`,
          cacheWrite5m: sql`${h.cacheWrite5m} + ${s.cacheWrite5m}`,
          cacheWrite1h: sql`${h.cacheWrite1h} + ${s.cacheWrite1h}`,
          cacheRewrite: sql`${h.cacheRewrite} + ${s.cacheRewrite}`,
          webSearch: sql`${h.webSearch} + ${s.webSearch}`,
          toolCalls: sql`${h.toolCalls} + ${s.toolCalls}`,
          workMs: sql`${h.workMs} + ${s.workMs}`,
        },
      })
      .run();
  }
  return [...days];
}

/** What a subagent's meta file says about it (agent-<id>.meta.json beside its transcript). */
export interface AgentInfo {
  kind: string | null;
  label: string | null;
  callId: string | null;
}

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/**
 * A subagent's kind, label and starting call from its meta file. A member of an agent team has
 * its name as `agentType`, and its kind in `spawnedAgentType`.
 */
export function readAgentMeta(transcriptPath: string): AgentInfo {
  let meta: Obj | null = null;
  try {
    const text = readFileSync(transcriptPath.replace(/\.jsonl$/, '.meta.json'), 'utf8');
    const value: unknown = text.length < 1 << 20 ? JSON.parse(text) : null;
    meta = value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
  } catch {
    meta = null;
  }
  if (!meta) return { kind: null, label: null, callId: null };
  const name = str(meta.name);
  const type = str(meta.agentType);
  const kind =
    str(meta.spawnedAgentType) ??
    str(meta.customAgentType) ??
    (type && type !== name ? type : null);
  const label = str(meta.description) ?? name;
  return {
    kind: kind ? clip(kind, 80) : null,
    label: label ? clip(redact(label), 200) : null,
    callId: str(meta.toolUseId),
  };
}

/** Records a subagent the first time its spending is stored. */
export function storeAgent(
  db: Db,
  sessionId: string,
  agentId: string,
  info: () => AgentInfo,
  startedAt: number | null,
): void {
  const known = db
    .select({ kind: t.usageAgents.kind })
    .from(t.usageAgents)
    .where(and(eq(t.usageAgents.sessionId, sessionId), eq(t.usageAgents.agentId, agentId)))
    .get();
  if (known) return;
  db.insert(t.usageAgents)
    .values({ sessionId, agentId, ...info(), startedAt })
    .onConflictDoNothing()
    .run();
}

/** The days a session's history covers. */
function daysOf(db: Db, sessionId: string): string[] {
  return db
    .selectDistinct({ day: t.usageHistory.day })
    .from(t.usageHistory)
    .where(eq(t.usageHistory.sessionId, sessionId))
    .all()
    .map((r) => r.day);
}

/**
 * Takes a session's history away before its transcripts are read again from the start, and
 * works its days out again. Inside the caller's transaction.
 */
export function resetHistory(db: Db, sessionId: string): void {
  const days = daysOf(db, sessionId);
  db.delete(t.usageHistory).where(eq(t.usageHistory.sessionId, sessionId)).run();
  db.delete(t.usageAgents).where(eq(t.usageAgents.sessionId, sessionId)).run();
  rollupDays(db, days);
}

/**
 * Takes away all the usage kept of a session (its history, and the per-day usage and time read
 * from its transcripts) before its transcripts are read again from the start, which adds it all
 * again: a session removed for good keeps them (src/core/removal.ts) and may come back. Inside the
 * caller's transaction.
 */
export function forgetKeptUsage(db: Db, sessionId: string): void {
  resetHistory(db, sessionId);
  db.delete(t.activityUsage).where(eq(t.activityUsage.sessionId, sessionId)).run();
  db.delete(t.activityDays).where(eq(t.activityDays.sessionId, sessionId)).run();
}

/**
 * Works out the day totals of `days` again from the per-session rows. Days before the cutoff
 * keep what they have: their per-session rows are gone.
 */
export function rollupDays(db: Db, days: readonly string[], now = Date.now()): void {
  const cutoff = cachedCutoff(db, now);
  const due = [...new Set(days)].filter((d) => d >= cutoff);
  if (due.length === 0) return;
  db.delete(t.usageDaily).where(inArray(t.usageDaily.day, due)).run();
  const placeholders = due.map(() => '?').join(', ');
  db.sqlite
    .query(
      `INSERT INTO usage_daily
         (day, project_id, kind, model, rate, sessions, replies, input, output, cache_read,
          cache_write_5m, cache_write_1h, cache_rewrite, web_search, tool_calls, work_ms)
       SELECT h.day, coalesce(s.project_id, r.project_id, ''),
         CASE WHEN h.agent_id = '' THEN '' ELSE coalesce(a.kind, '${UNKNOWN_KIND}') END,
         h.model, h.rate, count(DISTINCT h.session_id), sum(h.replies), sum(h.input),
         sum(h.output), sum(h.cache_read), sum(h.cache_write_5m), sum(h.cache_write_1h),
         sum(h.cache_rewrite), sum(h.web_search), sum(h.tool_calls), sum(h.work_ms)
       FROM usage_history h
       LEFT JOIN sessions s ON s.id = h.session_id
       LEFT JOIN removed_sessions r ON r.id = h.session_id AND s.id IS NULL
       LEFT JOIN usage_agents a ON a.session_id = h.session_id AND a.agent_id = h.agent_id
       WHERE h.day IN (${placeholders})
       GROUP BY 1, 2, 3, 4, 5`,
    )
    .run(...due);
}

/**
 * Per-session rows before the cutoff go, with subagents and flags of sessions left without any;
 * day totals before `usageDayKeepDays` go (kept for good by default). Hourly. Returns rows deleted.
 */
export function pruneHistory(db: Db, now = Date.now()): number {
  forgetCutoff();
  const settings = getSettings(db);
  const dayDays = settings.usageDayKeepDays ?? null;
  let deleted = 0;
  atomic(db, () => {
    const cutoff = sessionCutoff(db, now);
    deleted += db.sqlite.query('DELETE FROM usage_history WHERE day < ?').run(cutoff).changes;
    for (const table of ['usage_agents', 'usage_flags']) {
      deleted += db.sqlite
        .query(
          `DELETE FROM ${table} WHERE session_id NOT IN (SELECT DISTINCT session_id FROM usage_history)`,
        )
        .run().changes;
    }
    if (dayDays !== null) {
      const cutoff = dayOf(now - dayDays * DAY_MS);
      deleted += db.sqlite.query('DELETE FROM usage_daily WHERE day < ?').run(cutoff).changes;
    }
  });
  return deleted;
}
