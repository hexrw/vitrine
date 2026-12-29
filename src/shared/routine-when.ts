// A routine's schedule as typed in the New routine form or read back from the small model
// (docs/scheduling.md, "Routines"): on demand, once at a time, or a repeat from its first time.
// The one reader both sides use: the form reads what the owner types, and the server checks the
// model's line with it before anything of that line leaves the server. Plain data, no words
// beyond the refusals.
import { parseTimePhrase } from './repeat.ts';
import { spokenWhen } from './spoken-when.ts';
import type { RoutineWhen } from './types.ts';
import { parseWhen } from './when.ts';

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

/**
 * The schedule as the owner types it: as typed first, then, when the grammar refuses the words, the
 * common spoken forms read into it ("weekdays at half past eight", spoken-when.ts). The model's own
 * line is read by readRoutineWhen alone.
 */
export function readTypedWhen(
  text: string,
  now: number,
  tz?: string,
  passed: string = PASSED,
): { when: RoutineWhen } | { error: string } {
  const read = readRoutineWhen(text, now, tz, passed);
  if ('when' in read) return read;
  const spoken = spokenWhen(text);
  if (spoken === null) return read;
  const again = readRoutineWhen(spoken, now, tz, passed);
  return 'when' in again || again.error === passed ? again : read;
}

const UNTIL_HOW = 'such as "15 jan", "fri" or 2027-01-15';

/**
 * A routine's last day as typed: a date in the grammar times are read in, to the end of that day on
 * this computer's clock; one with a time of its own ends then.
 */
export function readUntil(text: string, now: number): { at: number } | { error: string } {
  const typed = text.trim();
  if (!typed) return { error: `give a date, ${UNTIL_HOW}` };
  const day = parseWhen(`${typed} 23:59`, now);
  const read = 'error' in day ? parseWhen(typed, now) : { at: day.at + 59_999 };
  if ('error' in read) return { error: `not a date: ${typed} (${UNTIL_HOW})` };
  return read.at > now ? read : { error: 'that day has passed' };
}
