// Carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"), as the pages say it:
// a typed one's line in the Scheduled block, a held one's words beside its Carry on button, and the
// carry-on's prompt recognised in the chat so it shows as Vitrine's and never as the owner's. The
// clock's words are passed in (`clockTime` on the page), so this stays free of the page's settings.
import type { CarryOnView } from '@shared/types';
import { tokensWords } from './format';
import { AFTER_SLEEP } from './glossary-terminal';
import { usd } from './wake-ups';

type Clock = (ms: number) => string;

/** A typed one: "Carried on after the Mac slept, 09:11, cache warm". */
export function carriedLine(v: CarryOnView, clock: Clock): string {
  const how =
    v.by === 'owner' ? AFTER_SLEEP.byYou : v.cache === 'warm' ? AFTER_SLEEP.warm : AFTER_SLEEP.gone;
  return AFTER_SLEEP.carried(clock(v.at ?? v.stoppedAt), how);
}

/**
 * A held one: "Stopped when the Mac slept at 04:23. Its cache has expired: carrying on reads about
 * 412k tokens again, about $3.30 at list price."
 */
export function heldLine(v: CarryOnView, clock: Clock): string {
  const reads =
    v.tokens !== null
      ? AFTER_SLEEP.reads(tokensWords(v.tokens), v.coldUsd !== null ? usd(v.coldUsd) : null)
      : AFTER_SLEEP.readsAll;
  const why = v.why ? AFTER_SLEEP.why[v.why] : undefined;
  return [AFTER_SLEEP.stopped(clock(v.stoppedAt)), why ? why(reads) : null]
    .filter(Boolean)
    .join(' ');
}

/** The Scheduled block's line for one, held or typed. */
export function carryOnLine(v: CarryOnView, clock: Clock): string {
  return v.state === 'held' ? heldLine(v, clock) : carriedLine(v, clock);
}

/**
 * A prompt that is a carry-on's, as the chat draws it: the time the Mac slept and its words
 * without the marker; null for any other prompt. The marker, with either word for the computer it
 * was typed on: src/core/after-sleep.ts.
 */
export function carryOnPrompt(text: string): { at: string; note: string } | null {
  const found =
    /^\s*\[Vitrine · the (?:Mac|computer) slept mid-response at (\d{2}:\d{2}) · carrying on\]\s*/.exec(
      text,
    );
  if (!found) return null;
  return { at: found[1] ?? '', note: text.slice(found[0].length) };
}
