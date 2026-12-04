import { describe, expect, test } from 'bun:test';
import type { ActivityResponse, TimelineEntry, TimelineKind } from '@shared/types';
import {
  activitySummary,
  duration,
  layoutTimeline,
  nearestMark,
  plainText,
  sessionStart,
} from './timeline';

const MIN = 60_000;

function entry(at: number, kind: TimelineKind, fields: Partial<TimelineEntry> = {}): TimelineEntry {
  return {
    at,
    kind,
    text: null,
    ref: null,
    status: null,
    runs: 1,
    durationMs: null,
    bySubagent: false,
    itemKind: null,
    ...fields,
  };
}

describe('layoutTimeline', () => {
  test('spreads one stretch of work across the track by time', () => {
    const t = layoutTimeline([
      entry(0, 'prompt'),
      entry(5 * MIN, 'commit'),
      entry(10 * MIN, 'test'),
    ]);
    expect(t.marks.map((m) => [m.kind, +m.x.toFixed(2), m.lane])).toEqual([
      ['prompt', 0, 0],
      ['commit', 0.5, 1],
      ['test', 1, 2],
    ]);
    expect(t.breaks).toEqual([]);
    expect([t.start, t.end]).toEqual([0, 10 * MIN]);
  });

  test('a long pause becomes a short break, so a day off does not flatten the work', () => {
    const t = layoutTimeline([
      entry(0, 'prompt'),
      entry(10 * MIN, 'commit'),
      entry(24 * 60 * MIN, 'prompt'),
      entry(24 * 60 * MIN + 10 * MIN, 'commit'),
    ]);
    expect(t.breaks).toHaveLength(1);
    const [a, b, c, d] = t.marks.map((m) => m.x);
    // Both stretches get most of the track; the break between them is narrow.
    expect((b ?? 0) - (a ?? 0)).toBeGreaterThan(0.4);
    expect((d ?? 0) - (c ?? 0)).toBeGreaterThan(0.4);
    expect((c ?? 0) - (b ?? 0)).toBeLessThan(0.1);
    expect(t.breaks[0]?.ms).toBe(24 * 60 * MIN - 10 * MIN);
  });

  test('leaves out idle and subagent entries; an empty timeline has no marks', () => {
    const t = layoutTimeline([entry(0, 'idle'), entry(5, 'subagent'), entry(10, 'item')]);
    expect(t.marks.map((m) => [m.kind, m.x])).toEqual([['item', 0.5]]);
    expect(layoutTimeline([]).marks).toEqual([]);
  });

  test('nearestMark finds the mark under the pointer, or none when too far', () => {
    const t = layoutTimeline([entry(0, 'prompt'), entry(10 * MIN, 'commit')]);
    expect(nearestMark(t.marks, 0.96, 0.05)?.kind).toBe('commit');
    expect(nearestMark(t.marks, 0.5, 0.05)).toBeNull();
  });
});

describe('activity words', () => {
  test('duration reads in hours and minutes', () => {
    expect(duration(0)).toBe('0 min');
    expect(duration(42 * MIN)).toBe('42 min');
    expect(duration(103 * MIN)).toBe('1 h 43 min');
    expect(duration(5 * 60 * MIN)).toBe('5 h');
  });

  test('the summary names commits, pull requests, checks and files that exist', () => {
    const response = {
      facts: { prompts: 7 },
      commits: [{}, {}],
      pullRequests: [{ created: true }, { created: false }],
      checks: [{ status: 'passed' }, { status: 'failed' }],
      filesTotal: 1,
    } as unknown as ActivityResponse;
    expect(activitySummary(response)).toBe(
      '7 prompts · 2 commits · 2 pull requests · 2 checks, 1 failed · 1 file',
    );
    expect(activitySummary({ ...response, facts: null } as ActivityResponse)).toBe(
      '2 commits · 2 pull requests · 2 checks, 1 failed · 1 file',
    );
    expect(
      activitySummary({
        facts: null,
        commits: [],
        pullRequests: [],
        checks: [],
        filesTotal: 0,
      } as unknown as ActivityResponse),
    ).toBeNull();
  });
});

describe('one number of pull requests', () => {
  test('the summary counts every pull request, opened or mentioned, as the tab does', () => {
    const response = {
      facts: null,
      commits: [],
      pullRequests: [{ created: true }, { created: true }, { created: false }],
      checks: [],
      filesTotal: 0,
    } as unknown as ActivityResponse;
    expect(activitySummary(response)).toBe('3 pull requests');
  });

  test('the session’s own count, when given, wins over the transcript’s', () => {
    const response = {
      facts: null,
      commits: [],
      pullRequests: [{ created: true }],
      checks: [],
      filesTotal: 0,
    } as unknown as ActivityResponse;
    expect(activitySummary(response, { pullRequests: 18 })).toBe('18 pull requests');
    expect(activitySummary(response, { pullRequests: 0 })).toBeNull();
  });
});

describe('sessionStart', () => {
  const activity = (startedAt: number | null, first: number | null) =>
    ({
      facts: startedAt === null ? null : { startedAt },
      timeline: first === null ? [] : [entry(first, 'prompt'), entry(first + 5 * MIN, 'commit')],
    }) as unknown as ActivityResponse;

  test('is the process start while the activity is not loaded', () => {
    expect(sessionStart(5000, undefined)).toBe(5000);
    expect(sessionStart(null, undefined)).toBeNull();
  });

  test('a resumed session started at its first timeline entry or transcript moment', () => {
    expect(sessionStart(10 * MIN, activity(4 * MIN, 3 * MIN))).toBe(3 * MIN);
    expect(sessionStart(10 * MIN, activity(2 * MIN, 3 * MIN))).toBe(2 * MIN);
    expect(sessionStart(null, activity(null, 3 * MIN))).toBe(3 * MIN);
  });

  test('keeps the process start when it is the earliest', () => {
    expect(sessionStart(MIN, activity(4 * MIN, 3 * MIN))).toBe(MIN);
  });
});

describe('plainText', () => {
  test('reads a Markdown report as plain sentences', () => {
    expect(
      plainText('## Done\n\n**PR #2112** is open; run `bun test` and see [the PR](https://x.y/1).'),
    ).toBe('Done\n\nPR #2112 is open; run bun test and see the PR.');
    expect(plainText('- one\n- two\n\n```ts\ncode\n```\nend')).toBe('• one\n• two\n\nend');
  });
});
