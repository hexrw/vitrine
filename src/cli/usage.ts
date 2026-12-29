// `vitrine usage` (docs/usage.md, "Plan limits"): how much of the plan's limits is used, what each
// window comes to at this rate, and whether work that starts by itself waits. From the readings
// Vitrine keeps: it asks nobody and changes nothing, so a session may run it too.
import { open } from '../core/db.ts';
import { heldByPlan, heldLine, planShareRules } from '../core/plan-share.ts';
import { timePrefs } from '../core/reminders.ts';
import { getSettings } from '../core/settings.ts';
import {
  agoText,
  type LimitsNow,
  planLimitsLine,
  readLimitsNow,
  resetClock,
  togetherLines,
  windowLine,
} from '../server/limits.ts';
import type { TimePrefs } from '../shared/time-format.ts';
import type { PlanHeld } from '../shared/types.ts';
import type { CommandSpec, Input } from './args.ts';
import { insideSession } from './common.ts';

/** The answer as lines: each account's windows, all of them together, what waits. */
export function usageLines(
  d: Pick<LimitsNow, 'accounts' | 'together'>,
  o: {
    now: number;
    held: PlanHeld | null;
    keepFrom: number;
    prefs?: TimePrefs;
    whose?: 'you' | 'the owner';
  },
): string[] {
  const { now, prefs = {} } = o;
  const accounts = d.accounts.flatMap((a) => [
    `${a.label ?? 'The account in use'}${a.active && d.accounts.length > 1 ? ' (active)' : ''}, read ${agoText(a.readAt, now)}`,
    ...a.windows.map((w) => `  ${windowLine(w, now, prefs)}`),
  ]);
  const waits = o.held
    ? `Work that starts by itself: ${heldLine(o.held, (at) => resetClock(at, now, prefs), o.whose).replace('Held', 'held')}`
    : o.keepFrom > 0
      ? `Work that starts by itself runs; it waits once ${o.keepFrom}% of the 5-hour window is used (planKeepFrom)`
      : 'Work that starts by itself runs, whatever is used (planKeepFrom is 0)';
  return [...accounts, ...togetherLines(d.together, now, prefs), waits];
}

async function run(input: Input): Promise<void> {
  const db = open();
  try {
    const now = Date.now();
    const settings = getSettings(db);
    const read = await readLimitsNow(db, now);
    const rules = planShareRules(settings);
    const held = heldByPlan('routine', { accounts: read.merged, rules, now });
    if (input.flag('json')) {
      // By its label: an account's key is the login's whole e-mail.
      const accounts = read.accounts.map(({ key: _key, ...a }) => a);
      console.log(JSON.stringify({ accounts, together: read.together, held }, null, 2));
      return;
    }
    if (settings.planLimits === false || read.accounts.length === 0) {
      console.log(`plan limits: ${planLimitsLine(db, now)}`);
      return;
    }
    const lines = usageLines(read, {
      now,
      held,
      keepFrom: rules.keepFrom,
      prefs: timePrefs(settings),
      whose: insideSession() ? 'the owner' : 'you',
    });
    for (const line of lines) console.log(line);
  } finally {
    db.sqlite.close();
  }
}

export const USAGE: CommandSpec[] = [
  {
    name: 'usage',
    group: 'look',
    summary: 'How much of the Claude plan’s limits is used, and when each runs out at this rate',
    details: [
      'Each window (5 hours, the week, a model’s week) with the share used, when it resets, and at ' +
        'this rate when it is spent or that it lasts; for the week also how far it is ahead of or ' +
        'behind an even pace. With several accounts known, each of them and all together. The last ' +
        'line says whether work that starts by itself (routines, wake-ups, sessions a session ' +
        'starts) waits so that some of the 5-hour window stays the owner’s, and until when.',
      'From the last readings Vitrine has, with their age: it asks Claude Code nothing. Refresh on ' +
        'the Usage page reads them anew.',
    ],
    examples: ['vitrine usage', 'vitrine usage --json'],
    options: [{ name: 'json', type: 'boolean', help: 'one JSON object' }],
    run,
  },
];
