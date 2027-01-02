// The improvements' nudges (docs/improvements.md): one short line, on a call that happens anyway,
// asking the session to suggest a change for future sessions with `vitrine suggest`. Never a Stop
// block: a block makes Claude continue the turn and re-send its whole context. Each nudge is
// claimed in the session's hook state (state.ts), so it holds across parallel hooks:
//   - the end of the work: appended to the note src/hooks/sections.ts sends after vitrine summary
//     or a pull request opened, once per session (told-improve);
//   - the owner's correction, from `vitrine hook prompt`: an owner-typed prompt that reads as a
//     correction, twice at most, an hour apart (improve-correction-1, -2);
//   - the same Bash command failing three times, from `vitrine hook post-tool-failure`: once
//     (fail-<hash> counts each command's failures, improve-failure is the claim).
// Nothing while the owner has the `improvements` setting off.
import { createHash } from 'node:crypto';
import type { Db } from '../core/db.ts';
import { improvementsOn } from '../core/suggestions.ts';
import { appendState, claim, readState } from './state.ts';

/** At the end of the work, once per session. */
export const END_NOTE =
  'Vitrine: if something here went wrong or was corrected that a future session would get wrong ' +
  'too, suggest the change once: vitrine suggest "<the change>" --what "<what went wrong>" ' +
  '--target global (or project). Most sessions suggest nothing.';

/** After the owner corrected the session. */
export const CORRECTION_NOTE =
  'Vitrine: if that is a standing preference your instructions lack, suggest it once the task is ' +
  'done: vitrine suggest "<the change>" --what "<what you got wrong>" --target global --from owner.';

/** After the same command failed for the third time. */
export const FAILURE_NOTE =
  'Vitrine: this command has now failed three times. If the cause would trip future sessions too ' +
  '(a wrong command or flag in their instructions), suggest the fix once the task is done: ' +
  'vitrine suggest "<the change>" --what "<what failed>" --target project --from failure.';

/** The least time between the two correction nudges. */
export const CORRECTION_GAP_MS = 3_600_000;
/** The failures of one command that bring the nudge. */
export const FAILURES = 3;

/**
 * Reads as a correction: begins with "no", or holds a negation ("don't", "do not", "didn't",
 * "stop"), "again", "always", "never", "why did you" or "I said". "not" alone is left out: most
 * prompts that hold it correct nothing.
 */
export const CORRECTION =
  /^\s*(no|nope)\b|\b(don['’]?t|do not|didn['’]?t|did not|stop|again|always|never)\b|\bwhy (did|didn['’]?t|did not) you\b|\bi (said|told you)\b/i;

/** What Vitrine types after a compaction or a restart, whole: words with no marker of their own. */
const OWN_PROMPTS =
  /^(Continue from the handoff\.|Vitrine was restarted while you were working, which cut off your last turn\. Continue where you left off\.)$/;

/**
 * The owner typed it: not a prompt the master agent typed (`master`, from matchSend: a send
 * matched, or the master's first line claimed), not teammate or harness text (it begins with a
 * tag), not one of Vitrine's own (a wake-up's marker, "Continue from the handoff."), not a slash or
 * shell command.
 */
export function ownerTyped(prompt: string, master: 'master' | 'claimed' | null): boolean {
  const text = prompt.trim();
  if (!text || master !== null || OWN_PROMPTS.test(text)) return false;
  return !/^(<|\[Vitrine\b|\/|!)/.test(text);
}

/** At the end of the work, once per session; null when said already or improvements are off. */
export function endOfWorkImprove(db: Db, sid: string): string | null {
  return improvementsOn(db) && claim(sid, 'told-improve') ? END_NOTE : null;
}

/** The owner corrected the session: the nudge, twice at most and an hour apart; null otherwise. */
export function correctionNote(
  db: Db,
  sid: string,
  prompt: string,
  master: 'master' | 'claimed' | null,
  now = Date.now(),
): string | null {
  if (!ownerTyped(prompt, master) || !CORRECTION.test(prompt) || !improvementsOn(db)) return null;
  const first = readState(sid, 'improve-correction-1');
  if (first === null) {
    return claim(sid, 'improve-correction-1', String(now)) ? CORRECTION_NOTE : null;
  }
  if (now - Number(first) < CORRECTION_GAP_MS) return null;
  return claim(sid, 'improve-correction-2', String(now)) ? CORRECTION_NOTE : null;
}

const commandKey = (command: string) =>
  createHash('sha256').update(command.replace(/\s+/g, ' ')).digest('hex').slice(0, 16);

/**
 * A Bash command failed: counted per command (its text, spaces collapsed); at its third failure
 * the nudge, once per session. Null otherwise.
 */
export function failureNote(db: Db, sid: string, command: string, now = Date.now()): string | null {
  const text = command.trim();
  if (!text || readState(sid, 'improve-failure') !== null) return null;
  if (appendState(sid, `fail-${commandKey(text)}`, String(now)) < FAILURES) return null;
  if (!improvementsOn(db)) return null;
  return claim(sid, 'improve-failure', text.slice(0, 200)) ? FAILURE_NOTE : null;
}
