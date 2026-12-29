// How long it counts that a linked computer said "the person is here, and I tell them what waits with
// you" (docs/computers.md, "One notification"), as rules over a clock. The computer that said it and
// the one that heard it go by the same: the first tells them for as long as the second may have been
// silent for it.

/** A word holds this long. It is said again every 15 or 30 seconds (`pingMs`, modes.ts). */
export const WORD_MS = 65_000;
/** What began to wait is heard on the other computer this much later at most. */
export const HEARD_LATE_MS = 30_000;

/** Until when a word holds: said again, longer; taken back, no more. `before`: until when it did. */
export const wordUntil = (before: number, on: boolean, now: number): number =>
  on ? now + WORD_MS : Math.min(before, now);

/** Whether something that began to wait while the word held may only be heard of now. */
export const stillCounts = (until: number, now: number): boolean => now < until + HEARD_LATE_MS;
