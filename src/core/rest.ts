// How a command waits between two looks at something (docs/slot.md, "Acquire and the queue"):
// for a command's loop that does nothing else, such as `vitrine session wait`. The server and the
// session daemon keep Bun's timers: what else happens on their event loop ends a late one.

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
