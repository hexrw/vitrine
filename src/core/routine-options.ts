// What a routine keeps in `routines.options`, a small JSON record whose unknown keys stay
// (docs/scheduling.md, "Routines"): its session's effort, its check, whether its runs share a memory
// (`long`), its end (a date, a number of runs, since when those count) and when it reached that. What
// tidying remembers is there too (src/core/routines.ts, `tidied`).
import { CHECK_SECONDS, checkFieldProblem } from '../shared/routine-check.ts';
import type { RoutineCheck, StartEffort } from '../shared/types.ts';

export type OptionsRecord = Record<string, unknown>;

export function readOptions(record: string | null): OptionsRecord {
  try {
    const value: unknown = JSON.parse(record ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as OptionsRecord)
      : {};
  } catch {
    return {};
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What an edit names of them; undefined leaves what is stored, null takes it away. */
export interface OptionsPatch {
  effort?: StartEffort | null;
  check?: RoutineCheck | null;
  until?: number | null;
  maxRuns?: number | null;
  long?: boolean | null;
}

/** Whether its runs share a memory (docs/long-living.md, "A routine's memory"). */
export const keepsMemory = (r: { options: string | null }): boolean =>
  readOptions(r.options).long === true;

/** A check as it is stored: only what it names itself. */
const kept = (c: RoutineCheck): RoutineCheck => ({
  command: c.command.trim(),
  ...(c.seconds ? { seconds: c.seconds } : {}),
  ...(c.nothingExit ? { nothingExit: c.nothingExit } : {}),
});

/** The record with these changed; every other key in it, one of another build's too, stays. */
export function optionsWith(
  record: string | null,
  patch: OptionsPatch,
  now: number,
): string | null {
  const next = readOptions(record);
  const put = (key: string, value: unknown) => {
    if (value === undefined) return;
    if (value === null) delete next[key];
    else next[key] = value;
  };
  put('effort', patch.effort);
  put('check', patch.check ? kept(patch.check) : patch.check);
  // Off is its absence, so that a routine without one is stored as before.
  put('long', patch.long === false ? null : patch.long);
  put('until', patch.until);
  if (patch.maxRuns !== undefined) {
    // The runs count from when they were first limited: a routine that has run for a year may be
    // given five more, and a larger number leaves those it had.
    put('runsFrom', patch.maxRuns === null ? null : (num(next.runsFrom) ?? now));
    put('maxRuns', patch.maxRuns);
  }
  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}

/** Its check, whole: the time it may take is said; null without one, or one that is not readable. */
export function checkOf(r: {
  options: string | null;
}): (RoutineCheck & { seconds: number; nothingExit: number | null }) | null {
  const { check } = readOptions(r.options);
  if (!check || typeof check !== 'object') return null;
  const c = check as Partial<RoutineCheck>;
  if (typeof c.command !== 'string') return null;
  const whole = {
    command: c.command,
    seconds: num(c.seconds) ?? CHECK_SECONDS,
    nothingExit: num(c.nothingExit),
  };
  return checkFieldProblem(whole) ? null : whole;
}

/** Whether one is stored that this build cannot read: its session must not start without it. */
export const checkUnread = (r: { options: string | null }): boolean =>
  readOptions(r.options).check !== undefined && checkOf(r) === null;

/** Its end as it is stored, and when it reached it. */
export interface RoutineEnd {
  until: number | null;
  maxRuns: number | null;
  /** Its runs count from here. */
  runsFrom: number;
  finished: { at: number; why: 'until' | 'runs' } | null;
}

export function endOf(r: { options: string | null }): RoutineEnd {
  const o = readOptions(r.options);
  const f = (o.finished ?? {}) as { at?: unknown; why?: unknown };
  const at = num(f.at);
  return {
    until: num(o.until),
    maxRuns: num(o.maxRuns),
    runsFrom: num(o.runsFrom) ?? 0,
    finished: at === null ? null : { at, why: f.why === 'runs' ? 'runs' : 'until' },
  };
}

/** The record once it reached its end, or (null) was given a later one. */
export function withFinished(
  record: string | null,
  finished: RoutineEnd['finished'],
): string | null {
  const { finished: _before, ...rest } = readOptions(record);
  const next = finished === null ? rest : { ...rest, finished };
  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}
