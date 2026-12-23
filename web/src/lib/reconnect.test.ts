import { describe, expect, test } from 'bun:test';
import { type PageSight, type ReconnectAction, reconnectStep, STREAMS_OPEN } from './reconnect';

/** Runs a page's sights through the rule; every action, in order. */
function run(sights: readonly PageSight[], remote: boolean): ReconnectAction[] {
  let state = STREAMS_OPEN;
  const actions: ReconnectAction[] = [];
  for (const sight of sights) {
    const step = reconnectStep(state, sight, remote);
    state = step.state;
    actions.push(...step.actions);
  }
  return actions;
}

describe('reconnectStep', () => {
  test('a remote page closes its streams when hidden', () => {
    expect(run(['hidden'], true)).toEqual(['close']);
  });
  test('shown again, it reopens them once and asks once for what it missed', () => {
    expect(run(['hidden', 'shown'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('visibilitychange and pageshow both saying it count once, either way', () => {
    expect(run(['hidden', 'hidden', 'shown', 'shown'], true)).toEqual([
      'close',
      'reopen',
      'refetch',
    ]);
  });
  test('shown without having been hidden (the first pageshow) does nothing', () => {
    expect(run(['shown'], true)).toEqual([]);
  });
  test('each time it is hidden and shown again', () => {
    expect(run(['hidden', 'shown', 'hidden', 'shown'], true)).toEqual([
      'close',
      'reopen',
      'refetch',
      'close',
      'reopen',
      'refetch',
    ]);
  });
  test('the network back while it shows: every stream anew, and what was missed', () => {
    expect(run(['online'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('the network back while hidden waits for the page to show', () => {
    expect(run(['hidden', 'online'], true)).toEqual(['close']);
    expect(run(['hidden', 'online', 'shown'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('a desk closes nothing; a stream that waits to try again tries as the page shows', () => {
    expect(run(['hidden', 'shown', 'online'], false)).toEqual(['hurry', 'hurry']);
  });
});
