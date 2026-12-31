// A routine's check before its session (docs/scheduling.md, "A check first"), as the form, the
// command and the runner share it: its limits, what an exit means, what is wrong with one as given;
// and which pauses a routine made itself. Plain functions, no Node.
import type { RoutineCheck } from './types.ts';

/** How long a check may take when it names no time of its own, and at most. */
export const CHECK_SECONDS = 30;
export const CHECK_SECONDS_MAX = 300;
export const CHECK_COMMAND_MAX = 2000;
/** From this exit on the check itself failed; from 1 up to it there is nothing to do. */
export const CHECK_FAILED_FROM = 100;

export type CheckVerdict = 'start' | 'nothing' | 'failed';

/** Whether the session starts, by the check's exit; null: it was stopped or never started. */
export function checkVerdict(exit: number | null, nothingExit: number | null = null): CheckVerdict {
  if (exit === 0) return 'start';
  if (exit === null || exit < 0 || exit >= CHECK_FAILED_FROM) return 'failed';
  return nothingExit === null || exit === nothingExit ? 'nothing' : 'failed';
}

export type CheckField = 'command' | 'seconds' | 'nothingExit';

const whole = (v: number | null | undefined, min: number, max: number): boolean =>
  v === null || v === undefined || (Number.isInteger(v) && v >= min && v <= max);

/** What is wrong with a check as given, and where; null when nothing is. */
export function checkFieldProblem(c: RoutineCheck): { field: CheckField; message: string } | null {
  if (!c.command.trim()) return { field: 'command', message: 'A check needs its command line.' };
  if (c.command.length > CHECK_COMMAND_MAX)
    return {
      field: 'command',
      message: `A check’s command line has at most ${CHECK_COMMAND_MAX} characters.`,
    };
  if (!whole(c.seconds, 1, CHECK_SECONDS_MAX))
    return {
      field: 'seconds',
      message: `A check takes 1 to ${CHECK_SECONDS_MAX} seconds, a whole number.`,
    };
  if (!whole(c.nothingExit, 1, CHECK_FAILED_FROM - 1))
    return {
      field: 'nothingExit',
      message: `The exit that means nothing to do is a whole number from 1 to ${CHECK_FAILED_FROM - 1}.`,
    };
  return null;
}

/** Whether a routine paused itself: after three failures, or at once for one that cannot pass. */
export const pausedItself = (why: string | null | undefined): boolean =>
  why === 'failures' || why === 'blocked';
