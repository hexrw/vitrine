import { describe, expect, test } from 'bun:test';
import type { HostedRoutineMark, HostedSession } from '@shared/types';
import { routineMark, routineMarksByClaudeSession } from './routine-mark';

const mark = (over: Partial<HostedRoutineMark> = {}): HostedRoutineMark => ({
  routineId: 'r-1a2b3c4d',
  name: 'Daily review',
  runId: 'run-1',
  outcome: 'running',
  ...over,
});

describe('the mark of a session a routine started', () => {
  test('the routine’s name short; its tooltip says the routine and how its run stands', () => {
    expect(routineMark({ routine: mark() })).toEqual({
      short: 'Daily review',
      label: 'Started by the routine “Daily review”. Its run: Running',
      failed: false,
    });
    expect(routineMark({ routine: mark({ outcome: 'limit' }) })).toEqual({
      short: 'Daily review',
      label: 'Started by the routine “Daily review”. Its run: Stopped at its limit',
      failed: true,
    });
  });

  test('none when no routine started it, or from an older server that does not send it', () => {
    expect(routineMark({ routine: null })).toBeNull();
    expect(routineMark({})).toBeNull();
  });

  test('the board finds each card’s mark by its Claude session', () => {
    const hosted = (
      id: string,
      claudeSessionId: string | null,
      routine?: HostedRoutineMark | null,
    ) => ({ id, claudeSessionId, routine }) as HostedSession;
    const marks = routineMarksByClaudeSession([
      hosted('h-1', 's-1', mark()),
      hosted('h-2', 's-2', null),
      hosted('h-3', null, mark({ runId: 'run-3' })),
      hosted('h-4', 's-4'),
    ]);
    expect([...marks.keys()]).toEqual(['s-1']);
    expect(marks.get('s-1')?.runId).toBe('run-1');
  });
});
