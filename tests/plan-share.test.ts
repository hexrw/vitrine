// The plan's share kept for the person (src/core/plan-share.ts, docs/scheduling.md "The plan's
// share kept for you"): when work that starts by itself waits, until when, and why, in words.
import { describe, expect, test } from 'bun:test';
import {
  heldByPlan,
  heldLine,
  type PlanShareRules,
  planShareRules,
  type ShareAccount,
} from '../src/core/plan-share.ts';
import type { PlanLimitWindow } from '../src/shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 28, 13, 0).getTime();
const RULES: PlanShareRules = { keepFrom: 85, weekAhead: 0 };

const five = (usedPercent: number, resetsAt: number | null = NOW + 2 * HOUR): PlanLimitWindow => ({
  key: 'five_hour',
  kind: 'five-hour',
  label: '5-hour',
  usedPercent,
  resetsAt,
});
const week = (usedPercent: number, resetsAt = NOW + 3.5 * DAY): PlanLimitWindow => ({
  ...five(usedPercent, resetsAt),
  key: 'seven_day',
  kind: 'weekly',
});
const account = (windows: PlanLimitWindow[], more: Partial<ShareAccount> = {}): ShareAccount => ({
  key: 'ada@example.com',
  active: true,
  readAt: NOW,
  windows,
  ...more,
});
const other = (windows: PlanLimitWindow[], more: Partial<ShareAccount> = {}) =>
  account(windows, { key: 'bob@example.com', active: false, ...more });

const held = (accounts: ShareAccount[], rules = RULES, now = NOW) =>
  heldByPlan('routine', { accounts, rules, now });

describe('the 5-hour window', () => {
  test('past the share: held until its reset', () => {
    expect(held([account([five(88), week(40)])])).toEqual({
      why: 'plan-share',
      about: 'five-hour',
      until: NOW + 2 * HOUR,
      left: 12,
      ahead: null,
    });
  });

  test('at the share, or under it, nothing is held', () => {
    expect(held([account([five(85)])])).toBeNull();
    expect(held([account([five(40)])])).toBeNull();
  });

  test('once the reset has passed, the old figure holds nothing', () => {
    expect(held([account([five(99)])], RULES, NOW + 2 * HOUR)).toBeNull();
  });

  test('a reading hours old still counts before its reset: use only grows until then', () => {
    expect(held([account([five(90)], { readAt: NOW - 2 * HOUR })])?.left).toBe(10);
  });

  test('with no reset known it counts only while fresh', () => {
    expect(held([account([five(90, null)])])).toMatchObject({ until: null });
    expect(held([account([five(90, null)], { readAt: NOW - 16 * MINUTE })])).toBeNull();
  });

  test('a refusal counts as all of it, whatever the figure said', () => {
    expect(held([account([{ ...five(70), severity: 'critical' }])])?.left).toBe(0);
  });
});

describe('several accounts', () => {
  test('one with room: nothing is held', () => {
    expect(held([account([five(95)]), other([five(20)])])).toBeNull();
    // Its window ended since it was read: all of it is free again.
    expect(held([account([five(95)]), other([five(99, NOW - MINUTE)])])).toBeNull();
  });

  test('none with room: until the first reset', () => {
    const both = [account([five(95)]), other([five(90, NOW + HOUR)])];
    expect(held(both)).toMatchObject({ until: NOW + HOUR, left: 10 });
  });

  test('one whose week is spent is not usable, though its 5-hour window is free', () => {
    const spent = other([five(0, null), week(100, NOW + 2 * DAY)]);
    expect(held([account([five(95)]), spent])).toMatchObject({ until: NOW + 2 * HOUR });
    expect(held([account([five(10), week(100)])])).toMatchObject({
      about: 'week-spent',
      until: NOW + 3.5 * DAY,
    });
  });

  test('a reading with no name counts only in use, or alone', () => {
    const unnamed = other([five(10)], { key: 'unknown' });
    expect(held([account([five(95)]), unnamed])).not.toBeNull();
    expect(held([account([five(95)]), { ...unnamed, active: true }])).toBeNull();
    expect(held([{ ...unnamed, windows: [five(95)] }])).not.toBeNull();
  });
});

describe('the week', () => {
  test('ahead of its pace holds nothing by default', () => {
    expect(held([account([week(90)])])).toBeNull();
  });

  test('set: held until an even pace has caught up', () => {
    // Half of the week gone, 70% used: 20 ahead. At 10 allowed, an even pace is at 60% in 16.8 h.
    const rules = { ...RULES, weekAhead: 10 };
    const h = held([account([five(10), week(70)])], rules);
    expect(h).toMatchObject({ about: 'week-ahead', ahead: 20, left: 30 });
    expect(h?.until).toBe(NOW + 0.1 * 7 * DAY);
    expect(held([account([week(70)])], rules, NOW + 0.1 * 7 * DAY)).toBeNull();
    expect(held([account([week(59)])], rules)).toBeNull();
  });

  test('both hold: the later of the two', () => {
    const rules = { ...RULES, weekAhead: 10 };
    expect(held([account([five(95), week(70)])], rules)).toMatchObject({ about: 'week-ahead' });
  });
});

describe('what never waits', () => {
  test('no reading at all', () => {
    expect(held([])).toBeNull();
    expect(held([account([])])).toBeNull();
  });

  test('a routine that runs a command: it asks nothing of the plan', () => {
    expect(
      heldByPlan('script', { accounts: [account([five(99)])], rules: RULES, now: NOW }),
    ).toBeNull();
  });

  test('the setting off, or the limits not read', () => {
    expect(held([account([five(100), week(100)])], { keepFrom: 0, weekAhead: 0 })).toBeNull();
    expect(planShareRules({})).toEqual({ keepFrom: 85, weekAhead: 0 });
    expect(planShareRules({ planLimits: false, planKeepFrom: 50 })).toEqual({
      keepFrom: 0,
      weekAhead: 0,
    });
  });
});

test('the words', () => {
  const time = () => '15:00';
  const h = held([account([five(88)])]);
  expect(h && heldLine(h, time)).toBe(
    'Held until 15:00: 12% of the 5-hour window is left, kept for you',
  );
  expect(h && heldLine({ ...h, until: null, left: 0 }, time, 'the owner')).toBe(
    'Held until the plan has room: the 5-hour window is used up',
  );
});
