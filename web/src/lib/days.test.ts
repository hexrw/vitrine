import { describe, expect, test } from 'bun:test';
import type { Day, DaySession, Milestone } from '@shared/types';
import { dayEntries, dayLanes, milestoneAnchor } from './day-lanes';
import { addDays, dayTitle, isoDay, olderRange, weeksToReach } from './days';
import { parseDaysSearch } from './route-search';

describe('calendar days', () => {
  test('writes a moment as its local day', () => {
    expect(isoDay(new Date(2026, 11, 3, 23, 59).getTime())).toBe('2026-12-03');
    expect(isoDay(new Date(2026, 0, 1, 0, 0).getTime())).toBe('2026-01-01');
  });

  test('adds and subtracts days across months, years and clock changes', () => {
    expect(addDays('2026-12-03', -1)).toBe('2026-12-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-25', -30)).toBe('2026-09-25');
  });

  test('names today, yesterday and older days in words', () => {
    expect(dayTitle('2026-12-03', '2026-12-03', 'en-GB')).toBe('Today');
    expect(dayTitle('2026-12-02', '2026-12-03', 'en-GB')).toBe('Yesterday');
    expect(dayTitle('2026-11-30', '2026-12-03', 'en-GB')).toBe('Monday 30 November');
    expect(dayTitle('2025-11-30', '2026-12-03', 'en-GB')).toBe('Sunday 30 November 2025');
  });

  test('loads the week before the oldest day shown', () => {
    expect(olderRange('2026-12-02')).toEqual({ from: '2026-11-25', to: '2026-12-01' });
  });
});

let at = 0;
function m(sessionId: string, kind: Milestone['kind'], fields: Partial<Milestone> = {}): Milestone {
  at += 60_000;
  return {
    at,
    sessionId,
    kind,
    text: kind,
    ref: null,
    status: null,
    itemKind: null,
    recordKind: null,
    recordState: null,
    decision: null,
    ...fields,
  };
}

function s(sessionId: string, firstAt: number | null): DaySession {
  return {
    sessionId,
    name: sessionId,
    projectId: null,
    project: null,
    status: 'idle',
    firstPrompt: null,
    firstAt,
    lastAt: firstAt,
    workMs: 0,
    activeMs: 0,
    prompts: 0,
    commits: 0,
    items: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

describe('a day asked for by its address', () => {
  test('reads a calendar day, and nothing else', () => {
    expect(parseDaysSearch({ day: '2026-11-20' })).toEqual({ day: '2026-11-20' });
    expect(parseDaysSearch({ day: '2026-13-45' })).toEqual({});
    expect(parseDaysSearch({ day: 'yesterday' })).toEqual({});
    expect(parseDaysSearch({})).toEqual({});
  });

  test('counts the weeks to load before today and yesterday so the day is among them', () => {
    const today = '2026-12-04';
    expect(weeksToReach(today, today)).toBe(0);
    expect(weeksToReach('2026-12-03', today)).toBe(0);
    expect(weeksToReach('2026-12-02', today)).toBe(1);
    expect(weeksToReach('2026-11-26', today)).toBe(1);
    expect(weeksToReach('2026-11-25', today)).toBe(2);
    expect(weeksToReach('2026-11-05', today)).toBe(4);
  });

  test('a day in the future needs nothing more', () => {
    expect(weeksToReach('2026-12-09', '2026-12-04')).toBe(0);
  });
});

describe('dayEntries', () => {
  test("folds a session's checks in a row into one entry with their results", () => {
    const list = [
      m('a', 'prompt'),
      m('a', 'test', { status: 'passed' }),
      m('a', 'test', { status: 'failed' }),
      m('a', 'build', { status: 'passed' }),
      m('a', 'commit'),
    ];
    const entries = dayEntries(list);
    expect(entries.map((e) => e.type)).toEqual(['milestone', 'checks', 'milestone']);
    const checks = entries[1];
    expect(checks?.type === 'checks' && [checks.count, checks.failed]).toEqual([3, 1]);
  });

  test('gathers published items in a row, so they show as one strip', () => {
    const entries = dayEntries([
      m('a', 'item', { ref: '1', itemKind: 'image' }),
      m('a', 'item', { ref: '2', itemKind: 'video' }),
      m('a', 'prompt'),
      m('a', 'item', { ref: '3', itemKind: 'image' }),
    ]);
    expect(entries.map((e) => (e.type === 'items' ? e.items.length : e.type))).toEqual([
      2,
      'milestone',
      1,
    ]);
  });
});

describe('dayLanes', () => {
  test('gives each session a lane, first to start first, with its marks on a shared clock', () => {
    at = new Date(2026, 11, 3, 9, 10).getTime();
    const milestones = [m('b', 'prompt'), m('a', 'prompt'), m('b', 'commit')];
    const day: Day = {
      day: '2026-12-03',
      sessions: [s('a', milestones[1]?.at ?? 0), s('b', milestones[0]?.at ?? 0)],
      milestones,
      omitted: 0,
      workMs: 0,
      activeMs: 0,
    };
    const layout = dayLanes(day);
    expect(layout.lanes.map((l) => l.session.sessionId)).toEqual(['b', 'a']);
    // The clock runs from the hour before the first mark to the hour after the last.
    expect(new Date(layout.start).getHours()).toBe(9);
    expect(new Date(layout.end).getHours()).toBe(10);
    const b = layout.lanes[0];
    expect(b?.marks.map((mark) => mark.milestone.kind)).toEqual(['prompt', 'commit']);
    for (const mark of b?.marks ?? []) {
      expect(mark.x).toBeGreaterThanOrEqual(0);
      expect(mark.x).toBeLessThanOrEqual(1);
    }
    expect(layout.ticks.map((t) => new Date(t.at).getHours())).toEqual([9, 10]);
  });

  test('is empty for a day with nothing', () => {
    const layout = dayLanes({
      day: '2026-12-03',
      sessions: [],
      milestones: [],
      omitted: 0,
      workMs: 0,
      activeMs: 0,
    });
    expect(layout.lanes).toEqual([]);
  });
});

describe('milestoneAnchor', () => {
  test('points into the row of the session page that holds it', () => {
    expect(milestoneAnchor(m('a', 'item', { ref: '42' }))).toBe('item-42');
    expect(milestoneAnchor(m('a', 'record', { ref: 'r1' }))).toBe('record-r1');
    expect(milestoneAnchor(m('a', 'decision', { ref: '7' }))).toBe('decision-7');
    expect(milestoneAnchor(m('a', 'commit', { ref: 'abc' }))).toBe('activity');
    expect(milestoneAnchor(m('a', 'start'))).toBe(null);
  });
});
