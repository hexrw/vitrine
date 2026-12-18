// Calls Vitrine makes to a model outside any conversation (docs/scheduling.md, "The When box"):
// one row per call with what it was for (its label), the model, what it cost at list price and how
// it ended. The day's caps count them here, so a restart does not reset them.
import { and, eq, gte, sql } from 'drizzle-orm';
import type { Db } from './db.ts';
import * as t from './schema.ts';

export type ModelCallOutcome = 'understood' | 'not-understood' | 'unavailable';

export interface ModelCall {
  label: string;
  at: number;
  model: string | null;
  costUsd: number | null;
  outcome: ModelCallOutcome;
}

export function recordModelCall(db: Db, call: ModelCall): void {
  db.insert(t.modelCalls)
    .values({ id: crypto.randomUUID(), ...call })
    .run();
}

/** The calls with this label since `since`, and what they cost together. */
export function modelCallsSince(
  db: Db,
  label: string,
  since: number,
): { calls: number; costUsd: number } {
  const c = t.modelCalls;
  const row = db
    .select({ n: sql<number>`count(*)`, cost: sql<number>`coalesce(sum(${c.costUsd}), 0)` })
    .from(c)
    .where(and(eq(c.label, label), gte(c.at, since)))
    .get();
  return { calls: Number(row?.n ?? 0), costUsd: Number(row?.cost ?? 0) };
}
