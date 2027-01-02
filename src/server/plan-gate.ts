// What the plan's limits say to the gate every start nobody pressed passes (mayStartByItself in
// src/core/start-gate.ts; docs/scheduling.md, "The plan's share kept for you"). The rule is
// src/core/plan-share.ts; here it gets the readings: the running service's (serve.ts), the kept ones
// for a scheduler with no service beside it, or, in the command, those and the accounts file the
// owner named.
import type { Db } from '../core/db.ts';
import { heldByPlan, planShareRules } from '../core/plan-share.ts';
import { getSettings } from '../core/settings.ts';
import type { PlanAsk } from '../core/start-gate.ts';
import { loadKept, mergeAccounts, readLimitsNow } from './limits.ts';

/** By what the store keeps, read again each time. */
export const storedPlan =
  (db: Db): PlanAsk =>
  (kind, now) =>
    heldByPlan(kind, {
      accounts: mergeAccounts(loadKept(db), []),
      rules: planShareRules(getSettings(db)),
      now,
    });

/** By the store and the accounts file, both read once: for the command. */
export async function readPlan(db: Db, at = Date.now()): Promise<PlanAsk> {
  const rules = planShareRules(getSettings(db));
  if (rules.keepFrom <= 0 && rules.weekAhead <= 0) return () => null;
  const { counted } = await readLimitsNow(db, at);
  return (kind, now) => heldByPlan(kind, { accounts: counted, rules, now });
}
