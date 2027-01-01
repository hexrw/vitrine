// How `vitrine slot acquire` waits its turn (docs/slot.md, "Acquire and the queue"): it asks every
// two seconds until its session holds a slot, and goes on asking after the computer slept.
import { type Slot, span, type Take, type Who } from './slot.ts';
import type { StartHold } from './start-gate.ts';

/** Longer than this between two tries: the computer slept. */
export const WOKE_MS = 60_000;
/** How often a waiter says what it waits for. */
const TELL_MS = 60_000;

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
