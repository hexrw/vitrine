// The mark of a session a routine started or prompted (docs/scheduling.md, "Routines"): on its
// board card and its Sessions row, the routine's name; its tooltip and accessible name say the
// routine and how its run stands. Nothing when no routine ran it, or from an older server that
// does not send HostedSession.routine.
import type { HostedRoutineMark, HostedSession, RoutineOutcome } from '@shared/types';
import { ROUTINE_MARK, ROUTINE_OUTCOMES } from './glossary-routine-mark';

/** The outcomes drawn red: failed, stopped at its limit, refused. */
export const FAILED_OUTCOMES: ReadonlySet<RoutineOutcome> = new Set(['failed', 'limit', 'refused']);

export interface RoutineMarkWords {
  short: string;
  label: string;
  failed: boolean;
}

export function routineMark(session: Pick<HostedSession, 'routine'>): RoutineMarkWords | null {
  const r = session.routine;
  if (!r) return null;
  return {
    short: r.name,
    label: ROUTINE_MARK.label(r.name, ROUTINE_OUTCOMES[r.outcome]),
    failed: FAILED_OUTCOMES.has(r.outcome),
  };
}

/** The board's cards are Claude sessions: each hosted session's mark by its Claude session. */
export function routineMarksByClaudeSession(
  sessions: readonly Pick<HostedSession, 'claudeSessionId' | 'routine'>[],
): Map<string, HostedRoutineMark> {
  const out = new Map<string, HostedRoutineMark>();
  for (const s of sessions)
    if (s.claudeSessionId && s.routine) out.set(s.claudeSessionId, s.routine);
  return out;
}
