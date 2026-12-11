import { describe, expect, test } from 'bun:test';
import type { SelfCompaction, SelfCompactRequest, SessionSelfCompact } from '@shared/types';
import { compactEntries, interleave } from './self-compact';

const request = (id: string, over: Partial<SelfCompactRequest>): SelfCompactRequest => ({
  id,
  at: 1_000,
  focus: 'coupon form',
  continueAfter: false,
  host: 'vitrine',
  state: 'compacted',
  reason: null,
  sentAt: null,
  compactedAt: null,
  handoff: null,
  itemId: null,
  ...over,
});

const sc = (over: Partial<SessionSelfCompact>): SessionSelfCompact => ({
  on: true,
  remindAt: 60,
  reminders: [],
  requests: [],
  compactions: [],
  ...over,
});

const compaction = (
  at: number,
  by: SelfCompaction['by'],
  over: Partial<SelfCompaction> = {},
): SelfCompaction => ({
  at,
  by,
  focus: null,
  before: 250_000,
  after: 22_000,
  request: null,
  handoff: null,
  itemId: null,
  ...over,
});

describe('self-compaction among the calls', () => {
  test('each compaction says who started it, its focus and sizes, and links its handoff', () => {
    const continued = request('r1', {
      state: 'continued',
      handoff: '/w/h.md',
      sentAt: 9_000,
      compactedAt: 10_000,
    });
    const entries = compactEntries(
      'sid-1',
      sc({
        requests: [continued],
        compactions: [
          compaction(5_000, 'auto'),
          compaction(10_000, 'claude', {
            focus: 'coupon form',
            request: 'r1',
            handoff: '/w/h.md',
          }),
          compaction(20_000, 'person', { focus: 'by hand' }),
        ],
      }),
    );
    expect(entries.map((e) => [e.kind, e.title, e.detail])).toEqual([
      ['compaction', 'Compacted with /compact', 'by hand · 250k → 22k'],
      [
        'compaction',
        'Compacted by Claude',
        'coupon form · 250k → 22k · continued from the handoff',
      ],
      ['compaction', 'Compacted by Claude Code', '250k → 22k'],
    ]);
    // The request it carried out is not listed again.
    expect(entries[1]?.link).toEqual({ sessionId: 'sid-1', hash: 'handoffs' });
    expect(entries[0]?.link).toBeNull();
  });

  test('requests not carried out, and reminders as quiet lines; newest first', () => {
    const entries = compactEntries(
      'sid-1',
      sc({
        reminders: [
          { at: 100, tokens: 250_000, window: 400_000, late: false },
          { at: 200, tokens: 330_000, window: 400_000, late: true },
        ],
        requests: [
          request('r1', { at: 300, state: 'failed', reason: 'the session was stopped' }),
          request('r2', { at: 400, state: 'cancelled' }),
          request('r3', { at: 500, host: 'none', state: 'asked', handoff: '/w/h.md' }),
          request('r4', { at: 600, state: 'compacted' }),
          request('r5', { at: 700, state: 'waiting', focus: 'tests next' }),
        ],
      }),
    );
    expect(entries.map((e) => [e.title, e.detail, e.failed])).toEqual([
      ['Compaction scheduled', 'once the turn ends · tests next', false],
      ['Claude asked for /compact', 'coupon form', false],
      ['Compaction cancelled', 'coupon form', false],
      ['Compaction not done', 'the session was stopped · coupon form', true],
      ["Reminded to compact: Claude Code's own compaction is near", '83% of 400k', false],
      ['Reminded to compact', '63% of 400k', false],
    ]);
    expect(entries.find((e) => e.key === 'request:r3')?.link).not.toBeNull();
    expect(compactEntries('sid-1', null)).toEqual([]);
  });

  test('woven into the calls by time, newest first', () => {
    const entries = compactEntries(
      's',
      sc({ compactions: [compaction(250, 'auto'), compaction(50, 'person')] }),
    );
    const nodes = [{ t: 300 }, { t: 200 }, { t: 100 }];
    expect(
      interleave(nodes, (n) => n.t, entries).map((x) => (x.entry ? `c${x.entry.at}` : x.node.t)),
    ).toEqual([300, 'c250', 200, 100, 'c50']);
  });
});
