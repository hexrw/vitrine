// How a line to a linked computer is kept (docs/computers.md, "Live"), as rules over a clock:
//
//   open    while a page is open here, and a minute after: its rows and what waits there, asked
//           again on every change; the other side looks at its store each second for it
//   quiet   the rest of the time: only that something waits there, or no longer does. It is no open
//           page to the other side, which looks at its store every ten seconds for it and says
//           nothing but `waits`, and that it is there, half as often
//
// Nothing runs for either while the computer sleeps, as nothing does; the first look after it finds
// the gap in the clock, ends what was open and tries again at once. A computer that cannot be
// reached is tried less and less often: when it is back it calls here itself, which is the sign to
// try it now (LinkClient.arrived).

export type LineMode = 'open' | 'quiet';

export interface Waits {
  /** After a line ended, before it is opened again, by how often that was tried. */
  againMs: readonly number[];
  /** Without a word this long: it cannot be reached. */
  silenceMs: number;
  /** The one timer of all lines: silence, sleep, what was heard put on disk. */
  lookMs: number;
  /** How often the other side says that it is there. */
  pingMs: number;
}

export const WAITS: Readonly<Record<LineMode, Waits>> = {
  open: {
    againMs: [1_000, 2_000, 5_000, 15_000, 30_000],
    silenceMs: 35_000,
    lookMs: 5_000,
    pingMs: 15_000,
  },
  quiet: {
    againMs: [1_000, 5_000, 15_000, 60_000, 120_000],
    silenceMs: 75_000,
    lookMs: 10_000,
    pingMs: 30_000,
  },
};

/** After the last page closed, a line stays open this long. */
export const LINGER_MS = 60_000;
/** A look this much later than it was due: the computer slept. */
export const SLEPT_MS = 15_000;

/** `closedAt`: when the last page closed; null when none was open since the start. */
export function modeAt(
  { pages, closedAt }: { pages: number; closedAt: number | null },
  now: number,
  lingerMs = LINGER_MS,
): LineMode {
  if (pages > 0) return 'open';
  return closedAt !== null && now - closedAt < lingerMs ? 'open' : 'quiet';
}

/**
 * How long a line that ended and is not open again yet shows nothing: a server that restarts is no
 * computer gone. The first try that fails after it says `away`; within ten seconds in both modes.
 */
export const GAP_MS = 5_000;
/** A try this old whose stream did not open began before the other computer was back. */
export const OLD_TRY_MS = 2_000;

/** How long until a line that ended is opened again, after `tries` that failed. */
export const againIn = (waits: Pick<Waits, 'againMs'>, tries: number): number =>
  waits.againMs[Math.min(tries, waits.againMs.length - 1)] ?? 0;

/** Whether the computer slept since the last look. */
export const sleptSince = (lookedAt: number, now: number, lookMs: number): boolean =>
  now - lookedAt > lookMs + SLEPT_MS;

/** Whether nothing was heard for too long. */
export const isSilent = (quietFrom: number, now: number, waits: Pick<Waits, 'silenceMs'>) =>
  now - quietFrom > waits.silenceMs;

/**
 * Whether what is open leads nowhere, once the other computer called here: a line on which its last
 * ping is overdue, or a try that should have been answered. It calls as it starts, so it may have
 * fallen over without a word, and what was open to it before then is heard on no more.
 */
export const leadsNowhere = (
  { quietFrom, stands }: { quietFrom: number; stands: boolean },
  now: number,
  waits: Pick<Waits, 'pingMs'>,
): boolean => now - quietFrom > OLD_TRY_MS + (stands ? waits.pingMs : 0);

/** How often a server looks whether another process wrote to its store, by who listens. */
export const STORE_LOOK_MS = 1_000;
export const QUIET_STORE_LOOK_MS = 10_000;

/** Null: nobody listens, nothing is looked at. `quiet`: linked computers with no page open. */
export function storeLookMs(
  { clients, quiet }: { clients: number; quiet: number },
  everyMs = STORE_LOOK_MS,
): number | null {
  if (clients > 0) return everyMs;
  return quiet > 0 ? Math.max(everyMs, QUIET_STORE_LOOK_MS) : null;
}

/** When a quiet line's store is looked at next: at once after a rest, else ten seconds apart. */
export const nextLookIn = (lookedAt: number | null, now: number, everyMs = QUIET_STORE_LOOK_MS) =>
  lookedAt === null ? 0 : Math.max(0, lookedAt + everyMs - now);
