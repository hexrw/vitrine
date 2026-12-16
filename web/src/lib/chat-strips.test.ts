import { describe, expect, test } from 'bun:test';
import type { SessionBackgroundTask, SessionState } from '@shared/types';
import { chatStrips } from './chat-strips';

const task = (over: Partial<SessionBackgroundTask>): SessionBackgroundTask => ({
  id: 't',
  kind: 'command',
  label: 'bun test',
  state: 'running',
  startedAt: 1,
  endedAt: null,
  ...over,
});
const state = (over: Partial<SessionState>): SessionState =>
  ({ goal: null, background: [], ...over }) as SessionState;

describe('the strips above the box', () => {
  test('only what is true now: work in the background, subagents running, an active goal', () => {
    const strips = chatStrips(
      state({
        background: [
          task({ id: 'a', label: 'bun run dev' }),
          task({ id: 'b', kind: 'monitor', label: 'watch the log' }),
          task({ id: 'c', state: 'done', label: 'npm ci' }),
          task({ id: 'd', kind: 'subagent', label: 'Review the cart' }),
          task({ id: 'e', kind: 'teammate', state: 'stopped', label: 'Old helper' }),
        ],
        goal: {
          condition: 'All tests pass',
          state: 'active',
          setAt: 1,
          endedAt: null,
          reason: null,
          turns: null,
          tokens: null,
          durationMs: null,
        },
      }),
    );
    expect(strips).toEqual([
      { kind: 'background', count: 2, labels: ['bun run dev', 'watch the log'] },
      { kind: 'subagents', count: 1, labels: ['Review the cart'] },
      { kind: 'goal', count: 1, labels: ['All tests pass'] },
    ]);
  });

  test('nothing when there is nothing: ended work, a goal met, no state', () => {
    expect(chatStrips(null)).toEqual([]);
    expect(
      chatStrips(
        state({
          background: [task({ state: 'failed' })],
          goal: {
            condition: 'Done',
            state: 'met',
            setAt: 1,
            endedAt: 2,
            reason: null,
            turns: 1,
            tokens: 10,
            durationMs: 5,
          },
        }),
      ),
    ).toEqual([]);
  });
});
