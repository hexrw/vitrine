// What the prompt hook tells a session about the plan's limits (docs/usage.md, "What a session is
// told"): one line when use runs ahead, so that it spends less, once per session, window and
// period. Nothing while use is even, while the readings are too old to speak of a rate, or with
// planLimitsTell off. Read from what Vitrine keeps; nobody is asked.
import type { Db } from '../core/db.ts';
import { timePrefs } from '../core/reminders.ts';
import { getSettings } from '../core/settings.ts';
import { type LimitsNow, readLimitsNow, resetClock } from '../server/limits.ts';
import { windowPhrase } from '../shared/limit-state.ts';
import { AHEAD_FROM, paceWords, rateWords, togetherWords } from '../shared/plan-forecast.ts';
import type { TimePrefs } from '../shared/time-format.ts';
import { claim } from './state.ts';

/** A week's pace read longer ago than this says little of now. */
const PACE_FRESH_MS = 86_400_000;
const PERIOD_MS = 15 * 60_000;

/** One thing worth a word: its text, and the window and period it is said once for. */
export interface LimitWord {
  key: string;
  text: string;
}

const periodKey = (kind: string, resetsAt: number | null) =>
  `limits-${kind}-${resetsAt === null ? 'open' : Math.round(resetsAt / PERIOD_MS)}`;

/**
 * What runs ahead now: with several accounts, all of them together, since the person goes on with
 * the next when one is spent; else the windows of the one in use.
 */
export function limitWords(
  d: Pick<LimitsNow, 'accounts' | 'together'>,
  now: number,
  prefs: TimePrefs = {},
): LimitWord[] {
  const time = (at: number) => resetClock(at, now, prefs);
  if (d.together.length > 0) {
    return d.together.flatMap((t) => {
      const key = periodKey(t.kind, t.resetsAt);
      if (t.says === 'runs-out' || t.says === 'spent') {
        return { key, text: togetherWords(t, time) ?? '' };
      }
      if (t.kind !== 'weekly' || t.ahead === null || t.ahead < AHEAD_FROM) return [];
      const text = `Across ${t.accounts} accounts, the week is ${paceWords(t.ahead)}`;
      return { key, text };
    });
  }
  const account = d.accounts.find((a) => a.active) ?? d.accounts[0];
  return (account?.windows ?? []).flatMap((w) => {
    const f = w.forecast;
    if (!f || (w.kind !== 'five-hour' && w.kind !== 'weekly')) return [];
    const rate = f.says === 'runs-out' ? rateWords(f, w.resetsAt, time) : null;
    const fresh = now - (w.readAt ?? account?.readAt ?? 0) < PACE_FRESH_MS;
    const pace = w.kind === 'weekly' && fresh && f.ahead >= AHEAD_FROM ? paceWords(f.ahead) : null;
    if (!rate && !pace) return [];
    const said = [`${Math.round(w.usedPercent)}% used`, rate, pace].filter(Boolean).join(', ');
    return { key: periodKey(w.kind, w.resetsAt), text: `${windowPhrase(w)}: ${said}` };
  });
}

/** For the prompt hook: the line, once per session and period; null when there is nothing new. */
export async function limitsPromptNote(
  db: Db,
  sid: string,
  now = Date.now(),
): Promise<string | null> {
  const settings = getSettings(db);
  if (settings.planLimitsTell === false || settings.planLimits === false) return null;
  const words = limitWords(await readLimitsNow(db, now), now, timePrefs(settings));
  const fresh = words.filter((w) => claim(sid, w.key));
  if (fresh.length === 0) return null;
  return `Vitrine, plan limits: ${fresh.map((w) => w.text).join('. ')}. Spend less from here: fewer subagents at once, narrower reads, no repeat checks (vitrine limits says how each subscription stands).`;
}
