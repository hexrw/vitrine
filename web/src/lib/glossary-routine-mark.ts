// The few routine words the first load and the Calendar need (docs/scheduling.md, "Routines"): the
// page's name for the column, a run's outcome and the mark on a board card and a Sessions row.
// Apart from glossary-routines.ts, whose words load with the Routines page and the palette: a
// module the first load imports goes into it whole.
import type { RoutineOutcome } from '@shared/types';

export const ROUTINES_PAGE = 'Routines';

/** A run's outcome in words. */
export const ROUTINE_OUTCOMES = {
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Done',
  failed: 'Failed',
  limit: 'Stopped at its limit',
  skipped: 'Skipped',
  refused: 'Refused',
  missed: 'Missed',
  nothing: 'Nothing to do',
} satisfies Record<RoutineOutcome, string>;

/** The mark on a board card and a Sessions row of a session a routine started. */
export const ROUTINE_MARK = {
  label: (name: string, outcome: string) => `Started by the routine “${name}”. Its run: ${outcome}`,
};
