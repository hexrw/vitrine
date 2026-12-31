// How loaded this machine is (docs/machine.md, "Its load"): fine, strained or critical, decided by
// a plain function over the last readings. A level is reached only by a load that lasts (or by the
// system's own word that memory is short) and left only once every reading of a minute is well under
// it, so neither a burst of ten seconds nor a load around the line moves it back and forth. The
// readings are src/core/machine-load-reads.ts; the server takes one every 15 seconds
// (src/server/load-watch.ts) and leaves its verdict in a small file (src/core/load-file.ts).
import type {
  AppSettings,
  LoadLevel,
  LoadReason,
  MachineLoad,
  MemoryPressure,
} from '../shared/types.ts';

/** The time between two readings. */
export const SAMPLE_MS = 15_000;
/** Readings in a row over the line: 2 minutes for strained, 1 for critical. */
const STRAINED_READINGS = 8;
const CRITICAL_READINGS = 4;
/** With the 5-minute load over the line too it has lasted already: two readings are enough. */
const LASTED_READINGS = 2;
/** Readings in a row, all well under the line, before a level is left: 1 minute. */
const CLEAR_READINGS = 4;
/** "Well under": this share of the line. */
const CLEAR_SHARE = 0.8;
/** Starts stay held this many readings after critical was left: 1 minute. */
const HOLD_READINGS = 4;
/** The swap's growth is taken over this many readings (5 minutes). */
export const SWAP_READINGS = 20;
/** Growth from which the machine counts as strained. */
const SWAP_GROWTH_MB = 1024;
/** Linux counts a process waiting for the disk as load: below this share of time spent waiting for
 * a processor (percent, /proc/pressure/cpu) the load is the disk's and does not count. */
const CPU_PRESSURE_MIN = 40;
/** Readings further apart than this many intervals do not follow each other: the machine slept. */
export const GAP_READINGS = 4;

export interface LoadReading {
  at: number;
  load1: number | null;
  load5: number | null;
  /** Percent of the last minute in which something waited for a processor; null where not known. */
  cpuPressure: number | null;
  memory: MemoryPressure | null;
  swapUsedMb: number | null;
}

/** The lines, as loads of the whole machine. */
export interface LoadLines {
  strained: number;
  critical: number;
}

export interface LoadState {
  level: LoadLevel | null;
  since: number | null;
  reasons: LoadReason[];
  /** Starts are held since `since`; `clearedAt`: critical was left then. */
  hold: { since: number; clearedAt: number | null } | null;
}

export const UNKNOWN: LoadState = { level: null, since: null, reasons: [], hold: null };

export interface LoadSettings {
  strainedPerCore: number;
  criticalPerCore: number;
  holds: boolean;
}

export function loadSettings(s: Partial<AppSettings>): LoadSettings {
  const strainedPerCore = s.loadStrainedPerCore ?? 2;
  return {
    strainedPerCore,
    // Critical is never the lower of the two, whatever was typed.
    criticalPerCore: Math.max(s.loadCriticalPerCore ?? 4, strainedPerCore),
    holds: s.loadHoldsStarts ?? true,
  };
}

export const loadLines = (s: LoadSettings, cores: number): LoadLines => ({
  strained: s.strainedPerCore * Math.max(1, cores),
  critical: s.criticalPerCore * Math.max(1, cores),
});

const RANK: Record<LoadLevel, number> = { fine: 0, strained: 1, critical: 2 };

/** The readings that follow each other up to the newest: those before a gap say nothing of now. */
export function contiguous(readings: readonly LoadReading[], every = SAMPLE_MS): LoadReading[] {
  let from = readings.length - 1;
  while (
    from > 0 &&
    (readings[from]?.at ?? 0) - (readings[from - 1]?.at ?? 0) <= GAP_READINGS * every
  )
    from--;
  return readings.slice(Math.max(0, from));
}

const over = (r: LoadReading, line: number) =>
  r.load1 !== null &&
  r.load1 >= line &&
  (r.cpuPressure === null || r.cpuPressure >= CPU_PRESSURE_MIN);

/** Whether the load has been over the line for that many readings, or the 5-minute load says so. */
function lasts(readings: readonly LoadReading[], line: number, count: number): boolean {
  const tail = (n: number) =>
    readings.length >= n && readings.slice(-n).every((r) => over(r, line));
  const newest = readings.at(-1);
  return tail(count) || (tail(LASTED_READINGS) && (newest?.load5 ?? 0) >= line);
}

/** How much the swap grew over the last 5 minutes; null when it is not known. */
export function swapGrowth(readings: readonly LoadReading[]): number | null {
  const known = readings.slice(-SWAP_READINGS - 1).filter((r) => r.swapUsedMb !== null);
  const [first] = known;
  const last = known.at(-1);
  if (!first || !last || known.length < 2) return null;
  return Math.max(0, (last.swapUsedMb ?? 0) - (first.swapUsedMb ?? 0));
}

const swapGrows = (readings: readonly LoadReading[]) =>
  (swapGrowth(readings) ?? 0) >= SWAP_GROWTH_MB;

/** Why the readings put the machine at least at `level`; empty when they do not. */
function reasonsFor(
  level: 'strained' | 'critical',
  readings: readonly LoadReading[],
  lines: LoadLines,
): LoadReason[] {
  const memory = readings.at(-1)?.memory ?? null;
  const reasons: LoadReason[] = [];
  if (lasts(readings, lines[level], level === 'critical' ? CRITICAL_READINGS : STRAINED_READINGS))
    reasons.push('cpu');
  if (memory === 'critical' || (level === 'strained' && memory === 'warn')) reasons.push('memory');
  if (level === 'strained' && swapGrows(readings)) reasons.push('swap');
  return reasons;
}

/** Whether every reading of the last minute is well under `level`. */
function clearOf(
  level: 'strained' | 'critical',
  readings: readonly LoadReading[],
  lines: LoadLines,
): boolean {
  if (readings.length < CLEAR_READINGS) return false;
  if (level === 'strained' && swapGrows(readings)) return false;
  return readings.slice(-CLEAR_READINGS).every((r) => {
    const quiet =
      r.load1 === null ||
      r.load1 < lines[level] * CLEAR_SHARE ||
      (r.cpuPressure !== null && r.cpuPressure < CPU_PRESSURE_MIN);
    const room = r.memory !== 'critical' && (level === 'critical' || r.memory !== 'warn');
    return quiet && room;
  });
}

/**
 * The machine's state from its readings (oldest first, the newest the one just taken) and the state
 * before it: up as soon as the readings say so, down only once they are clear of the level.
 */
export function assess(
  all: readonly LoadReading[],
  before: LoadState,
  lines: LoadLines,
  every = SAMPLE_MS,
): LoadState {
  const readings = contiguous(all, every);
  const newest = readings.at(-1);
  if (!newest || (newest.load1 === null && newest.memory === null)) return UNKNOWN;
  // After a gap the machine slept: what was said before it is over.
  const kept = readings.length < all.length && readings.length === 1 ? UNKNOWN : before;

  const critical = reasonsFor('critical', readings, lines);
  const strained = reasonsFor('strained', readings, lines);
  const wanted: LoadLevel =
    critical.length > 0 ? 'critical' : strained.length > 0 ? 'strained' : 'fine';
  const was = kept.level ?? 'fine';
  let level: LoadLevel = wanted;
  if (RANK[was] > RANK[wanted]) {
    level = was;
    if (was === 'critical' && clearOf('critical', readings, lines)) level = 'strained';
    if (level === 'strained' && wanted === 'fine' && clearOf('strained', readings, lines))
      level = 'fine';
  }
  const found = level === 'critical' ? critical : level === 'strained' ? strained : [];
  // On the way down nothing is over the line any more: the reasons it came with stay.
  const reasons = found.length > 0 || level === 'fine' ? found : kept.reasons;

  let hold = kept.hold;
  if (level === 'critical') hold = { since: hold?.since ?? newest.at, clearedAt: null };
  else if (hold) {
    const clearedAt = hold.clearedAt ?? newest.at;
    hold = newest.at - clearedAt >= HOLD_READINGS * every ? null : { ...hold, clearedAt };
  }
  return {
    level,
    since: kept.level === level && kept.since !== null ? kept.since : newest.at,
    reasons,
    hold,
  };
}

/** The state as the page, the command and a session read it. */
export function loadView(
  state: LoadState,
  readings: readonly LoadReading[],
  lines: LoadLines,
  cores: number,
  holds: boolean,
): MachineLoad {
  const newest = readings.at(-1);
  return {
    level: state.level,
    since: state.since,
    reasons: state.reasons,
    load1: newest?.load1 ?? null,
    load5: newest?.load5 ?? null,
    cores,
    strainedAt: lines.strained,
    criticalAt: lines.critical,
    memory: newest?.memory ?? null,
    swapUsedMb: newest?.swapUsedMb ?? null,
    swapGrewMb: swapGrowth(readings),
    heldSince: holds ? (state.hold?.since ?? null) : null,
    at: newest?.at ?? null,
  };
}
