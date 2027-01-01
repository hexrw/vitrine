// How `vitrine slot acquire` waits its turn (docs/slot.md, "Acquire and the queue"): it asks every
// two seconds until its session holds a slot, and goes on asking after the computer slept.
import { type Slot, span, type Take, type Who } from './slot.ts';
import type { StartHold } from './start-gate.ts';

/** Longer than this between two tries: the computer slept. */
export const WOKE_MS = 60_000;
/** How often a waiter says what it waits for. */
const TELL_MS = 60_000;
/** A signal is heard at most this much later. */
const SLICE_MS = 250;

/**
 * Waits `ms` without a timer of Bun's. A Mac that wakes from hibernation reads, for a moment, the
 * clock as it was hours ago, and Bun works out from that clock how long to wait for its next
 * timer: one pending then comes those hours late, and a command that only waits has nothing else
 * that would wake it. Here each slice is the system's own wait, which reads no clock, and between
 * two of them the event loop has a turn, so that a signal is heard.
 */
export async function rest(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= SLICE_MS) {
    Bun.sleepSync(Math.min(SLICE_MS, left));
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

export interface Waiting {
  slot: Pick<Slot, 'take' | 'reap' | 'reapDue'>;
  who: Who;
  /** The waiter's own process. */
  pid: number;
  /** Its place in the queue, kept current: null once it has none. */
  place: { ticket: number | null };
  /** One try only. */
  once?: boolean;
  pollMs: number;
  /** The wall clock. */
  now(): number;
  rest(ms: number): Promise<void>;
  say(text: string): void;
  /** Its turn came and this machine's state holds it back. */
  held?(gate: StartHold): void;
}

/** Asks until the session holds a slot, or once; the last answer. */
export async function waitTurn(w: Waiting): Promise<{ take: Take; text: string }> {
  let last = w.now();
  let told: number | null = null;
  for (;;) {
    const now = w.now();
    if (now - last > WOKE_MS) {
      w.say(`this computer slept (no try for ${span(now - last)}); asking again`);
      told = null;
    }
    last = now;
    if (w.slot.reapDue()) await w.slot.reap();
    const tried = w.slot.take(w.place.ticket ?? 0, w.who, w.pid);
    w.place.ticket = tried.take === 'waiting' ? tried.ticket : null;
    if (tried.gate) w.held?.(tried.gate);
    if (tried.take !== 'waiting' || w.once) return tried;
    if (told === null || now - told >= TELL_MS || now < told) {
      w.say(tried.text);
      told = now;
    }
    await w.rest(w.pollMs);
  }
}
