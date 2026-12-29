// The gate every start nobody pressed passes through (docs/scheduling.md, "The plan's share kept for
// you"): `gate(kind, now)` gives the reason it may not start by itself now, or null. The rule is
// src/core/plan-share.ts; here it gets the readings: the running service's, or, in a process of its
// own (the command), the kept ones and the accounts file.
import type { Db } from '../core/db.ts';
import { heldByPlan, planShareRules, type Unattended } from '../core/plan-share.ts';
import { getSettings } from '../core/settings.ts';
import type { PlanHeld } from '../shared/types.ts';
import { loadKept, mergeAccounts, readLimitsNow } from './limits.ts';

export type Gate = (kind: Unattended, now: number) => PlanHeld | null;

/** The gate from what the store keeps: for a scheduler with no limits service beside it. */
export const storeGate =
  (db: Db): Gate =>
  (kind, now) =>
    heldByPlan(kind, {
      accounts: mergeAccounts(loadKept(db), []),
      rules: planShareRules(getSettings(db)),
      now,
    });

/** The gate asked once from the command, the accounts file read for it. */
export async function askGate(
  db: Db,
  kind: Unattended,
  now = Date.now(),
): Promise<PlanHeld | null> {
  const rules = planShareRules(getSettings(db));
  if (rules.keepFrom <= 0 && rules.weekAhead <= 0) return null;
  const { merged } = await readLimitsNow(db, now);
  return heldByPlan(kind, { accounts: merged, rules, now });
}
