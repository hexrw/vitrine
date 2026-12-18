// A routine's schedule as typed in the New routine form or read back from the small model
// (docs/scheduling.md, "Routines"): on demand, once at a time, or a repeat from its first time.
// The one reader both sides use: the form reads what the owner types, and the server checks the
// model's line with it before anything of that line leaves the server. Plain data, no words
// beyond the refusals.
import { parseTimePhrase } from './repeat.ts';
import type { RoutineWhen } from './types.ts';

const DEMAND_WORDS = /^(|on demand|demand|never|manual|manually|only on run now)$/;

/** The refusal for a single time already gone; the web app passes its glossary's words. */
export const PASSED = 'That time has passed.';

/** The schedule as typed, read: on demand, once at a time, or a repeat from its first time. */
export function readRoutineWhen(
  text: string,
  now: number,
  tz?: string,
  passed: string = PASSED,
): { when: RoutineWhen } | { error: string } {
  const t = text.trim().toLowerCase();
  if (DEMAND_WORDS.test(t)) return { when: { kind: 'demand' } };
  const parsed = parseTimePhrase(text, now, tz);
  if ('error' in parsed) return parsed;
  if (parsed.repeat)
    return { when: { kind: 'repeat', first: parsed.at, repeat: parsed.repeat, tz: tz ?? null } };
  if (parsed.at <= now) return { error: passed };
  return { when: { kind: 'once', at: parsed.at } };
}
