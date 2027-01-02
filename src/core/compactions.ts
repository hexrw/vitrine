// When a session's conversation was compacted, from what the store holds already: the indexer
// keeps the times of the compactions it read in a transcript's state (extract.ts), and the
// compactions a session asked for with `vitrine compact` keep their own (compact-store.ts). Both
// come back when a transcript is read anew, after a move to another computer too.
import { and, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { SessionCompactions } from '../shared/types.ts';
import type { Db } from './db.ts';
import { COMPACTIONS_KEPT } from './extract.ts';
import * as t from './schema.ts';

/** A request's time and the transcript's within this are one compaction. */
const SAME_MS = 10 * 60_000;

/** The compactions known of these sessions, oldest first. */
export function compactionTimes(db: Db, sessionIds: readonly string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0) return out;
  const add = (session: string, at: number, apart: number) => {
    const known = out.get(session) ?? [];
    if (known.some((k) => Math.abs(k - at) <= apart)) return;
    out.set(session, [...known, at]);
  };
  const { state } = t.transcripts;
  for (const row of db
    .select({
      session: t.transcripts.sessionId,
      times: sql<
        string | null
      >`case when json_valid(${state}) then json_extract(${state}, '$.compactions') end`,
    })
    .from(t.transcripts)
    .where(and(inArray(t.transcripts.sessionId, ids), isNull(t.transcripts.agentId)))
    .all()) {
    const times: unknown = row.times === null ? [] : JSON.parse(row.times);
    if (!Array.isArray(times)) continue;
    for (const at of times) if (typeof at === 'number') add(row.session, at, 0);
  }
  for (const row of db
    .select({ session: t.compactRequests.sessionId, at: t.compactRequests.compactedAt })
    .from(t.compactRequests)
    .where(and(inArray(t.compactRequests.sessionId, ids), isNotNull(t.compactRequests.compactedAt)))
    .all()) {
    if (row.at !== null) add(row.session, row.at, SAME_MS);
  }
  for (const times of out.values()) times.sort((a, b) => a - b);
  return out;
}

/**
 * How often a session was compacted and when last, Claude Code's own compactions among them; null
 * when it never was. The indexer keeps the times of the newest COMPACTIONS_KEPT.
 */
export function compactionsOf(db: Db, sessionId: string): SessionCompactions | null {
  const times = compactionTimes(db, [sessionId]).get(sessionId) ?? [];
  const lastAt = times.at(-1);
  if (lastAt === undefined) return null;
  const atLeast = times.length >= COMPACTIONS_KEPT;
  return { count: times.length, ...(atLeast ? { atLeast } : {}), lastAt };
}
