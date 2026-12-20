// The master's scheduled check-ins (docs/master.md, "Check-ins"): the times of day and when one is
// due, as plain functions of the clock, for the server's scheduler tick, `vitrine master status`
// and the settings' check. Times are the machine's local time of day, HH:MM.
//
// A slot is due on a tick the scheduler counts as settled (not the one that saw the Mac wake or the
// server start after a gap), once: the newest slot not decided yet. On time means within
// ON_TIME_MS; later than that it runs only when a recorded gap (the Mac asleep, the server down)
// covers it, and never once LATE_MAX_MS late. Earlier missed slots fold into the newest.

/** A time of day, 00:00 to 23:59. */
export const CHECK_IN_TIME = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
export const CHECK_IN_TIMES_MAX = 6;
export const CHECK_IN_DEFAULT_TIMES: readonly string[] = ['09:00'];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A slot this late with no gap behind it is still on time (a tick, a deploy). */
export const ON_TIME_MS = 15 * MINUTE;
/** A slot missed for this long or more is not made up. */
export const LATE_MAX_MS = 3 * HOUR;
/** Never two check-ins the schedule sends within this. */
export const APART_MS = 30 * MINUTE;
/** The longest a check-in's text is asked to be, in words. */
export const CHECK_IN_WORDS = 120;
/** The most cards a check-in carries. */
export const CHECK_IN_CARDS = 3;

const TIME = new RegExp(CHECK_IN_TIME);

/** The valid times, each once, earliest first; the default when none is set. */
export function checkInTimes(value: readonly string[] | null | undefined): string[] {
  const given = value ?? CHECK_IN_DEFAULT_TIMES;
  return [...new Set(given.filter((x) => TIME.test(x)))].sort().slice(0, CHECK_IN_TIMES_MAX);
}

/** A time of day on the local day holding `day`, in ms. */
export function slotOn(day: number, time: string): number {
  const d = new Date(day);
  const [h, m] = time.split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h ?? 0, m ?? 0).getTime();
}

/** Every slot of yesterday, today and tomorrow, earliest first. */
function slotsAround(times: readonly string[], now: number): number[] {
  const d = new Date(now);
  const days = [-1, 0, 1].map((n) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12).getTime(),
  );
  return days.flatMap((day) => times.map((time) => slotOn(day, time))).sort((a, b) => a - b);
}

/** The newest slot at or before `now`, or null. */
export function lastSlot(times: readonly string[], now: number): number | null {
  const past = slotsAround(times, now).filter((at) => at <= now);
  return past.length > 0 ? (past[past.length - 1] ?? null) : null;
}

/** The first slot after `now`, or null when there are no times. */
export function nextSlot(times: readonly string[], now: number): number | null {
  return slotsAround(times, now).find((at) => at > now) ?? null;
}

export interface DueInput {
  now: number;
  /** The scheduler's tick came a normal interval after the last one (it saw no gap). */
  settled: boolean;
  times: readonly string[];
  /** The newest slot the schedule decided already (sent, nothing new, held), or null. */
  decided: number | null;
  /** Whether a recorded gap (the Mac asleep, the server down) covers this moment. */
  gapAt: (at: number) => boolean;
}

/** The slot to decide on this tick, or null: none came due, it was decided, or it is too late. */
export function dueSlot(i: DueInput): number | null {
  if (!i.settled) return null;
  const slot = lastSlot(i.times, i.now);
  if (slot === null || (i.decided !== null && slot <= i.decided)) return null;
  const late = i.now - slot;
  if (late >= LATE_MAX_MS) return null;
  if (late > ON_TIME_MS && !i.gapAt(slot)) return null;
  return slot;
}
