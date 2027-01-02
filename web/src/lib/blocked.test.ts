import { describe, expect, test } from 'bun:test';
import { blockedLine, refuserName, shortWhy } from '@shared/blocked-words';
import type { BlockedEvent } from '@shared/types';
import { groupEvents, parseBlockedSearch } from './blocked';
import { BLOCKER, REFUSED } from './glossary-blocked';

let n = 0;
const event = (over: Partial<BlockedEvent>): BlockedEvent => ({
  id: `e${++n}`,
  sessionId: 's1',
  hostedId: null,
  at: n,
  tool: 'Bash',
  target: 'gh pr merge 99',
  by: 'auto',
  guard: null,
  reason: '[Merge Without Review]',
  liftedAt: null,
  blockerId: null,
  ...over,
});

describe('what was refused, by what was tried', () => {
  test('one group per thing, the one refused last first, its newest refusal speaking for it', () => {
    const events = [
      event({ at: 1 }),
      event({ at: 3, target: 'npm publish', by: 'rule' }),
      event({ at: 5, by: 'vitrine', guard: 'never-run', reason: 'On the list', liftedAt: 9 }),
    ];
    const groups = groupEvents(events);
    expect(groups.map((g) => [g.what, g.count, g.by, g.lifted])).toEqual([
      ['gh pr merge 99', 2, 'Vitrine: never-run list', true],
      ['npm publish', 1, 'Permission rule', false],
    ]);
    expect(groups[0]?.events.map((e) => e.at)).toEqual([5, 1]);
  });

  test('across sessions the same command of two sessions is two groups', () => {
    const events = [event({}), event({ sessionId: 's2' })];
    expect(groupEvents(events)).toHaveLength(1);
    expect(groupEvents(events, { perSession: true })).toHaveLength(2);
  });

  test('a call that names nothing is called by its tool', () => {
    expect(groupEvents([event({ tool: 'ExitPlanMode', target: null })])[0]?.what).toBe(
      'ExitPlanMode',
    );
  });
});

describe('the words', () => {
  test('who refused, in full and in a row; the session’s own reason where nobody is known', () => {
    expect(refuserName({ by: 'vitrine', guard: 'slot' })).toBe('Vitrine: heavy slot');
    expect(shortWhy({ by: 'rule', guard: null, why: 'x' })).toBe('a permission rule refused');
    expect(blockedLine({ what: 'Sending', by: null, guard: null, why: 'no key' })).toBe(
      'Blocked: Sending: no key',
    );
    expect(blockedLine({ what: 'Sending', by: null, guard: null, why: null })).toBe(
      'Blocked: Sending',
    );
    expect([BLOCKER.often(1), BLOCKER.often(3), REFUSED.times(2)]).toEqual([
      null,
      'refused 3 times',
      '2 times',
    ]);
  });
});

test('the address holds who refused and which session, and nothing else', () => {
  expect(parseBlockedSearch({ by: 'auto', session: 'abc-1', x: 1 })).toEqual({
    by: 'auto',
    session: 'abc-1',
  });
  expect(parseBlockedSearch({ by: 'nobody', session: '../etc' })).toEqual({});
});
