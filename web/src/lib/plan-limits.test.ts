import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { PlanLimitsResponse, PlanLimitWindow } from '@shared/types';
import { setTimePrefs } from './format';
import { USAGE } from './glossary-usage';
import {
  limitRows,
  limitsState,
  limitsSummary,
  readText,
  resetText,
  timeLeft,
  toneOf,
  windowLabel,
} from './plan-limits';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Friday 18 December 2026, 11:50 local time.
const NOW = new Date(2026, 11, 18, 11, 50).getTime();
const AT_TWO = new Date(2026, 11, 18, 14, 0).getTime();
const TUESDAY = new Date(2026, 11, 22, 9, 0).getTime();

beforeAll(() => setTimePrefs({ timeFormat: '24h' }));
afterAll(() => setTimePrefs({}));

const win = (over: Partial<PlanLimitWindow>): PlanLimitWindow => ({
  key: 'five_hour',
  kind: 'five-hour',
  label: '5-hour window',
  usedPercent: 40,
  resetsAt: AT_TWO,
  severity: null,
  ...over,
});

const response = (over: Partial<PlanLimitsResponse> = {}): PlanLimitsResponse => ({
  limits: {
    readAt: NOW - 3 * MINUTE,
    windows: [
      win({ usedPercent: 42.4 }),
      win({
        key: 'seven_day',
        kind: 'weekly',
        label: 'Weekly',
        usedPercent: 63,
        resetsAt: TUESDAY,
      }),
      win({
        key: 'model:Fable',
        kind: 'weekly-model',
        label: 'Fable',
        usedPercent: 91,
        resetsAt: TUESDAY,
      }),
    ],
  },
  reason: null,
  checkedAt: NOW - 3 * MINUTE,
  nextReadAt: NOW + 2 * MINUTE,
  warnAt: 90,
  now: NOW,
  ...over,
});

describe('plan limits in words', () => {
  test('each kind of window has its name', () => {
    expect(windowLabel(win({}))).toBe('5-hour window');
    expect(windowLabel(win({ kind: 'weekly', label: 'Weekly' }))).toBe('Weekly, all models');
    expect(windowLabel(win({ kind: 'weekly-model', label: 'Fable' }))).toBe('Weekly, Fable');
    expect(windowLabel(win({ kind: 'other', label: 'seven day haiku' }))).toBe('seven day haiku');
  });

  test('how loud: Claude Code’s word first, then the share against warnAt', () => {
    expect(toneOf(win({ usedPercent: 10, severity: 'critical' }), 90)).toBe('critical');
    expect(toneOf(win({ usedPercent: 10, severity: 'warning' }), 90)).toBe('warning');
    expect(toneOf(win({ usedPercent: 100 }), 90)).toBe('critical');
    expect(toneOf(win({ usedPercent: 90 }), 90)).toBe('warning');
    expect(toneOf(win({ usedPercent: 89 }), 90)).toBe('normal');
    expect(toneOf(win({ usedPercent: 95 }), 0)).toBe('normal');
  });

  test('time left in its two largest units', () => {
    expect(timeLeft(30_000)).toBe(USAGE.limits.underMinute);
    expect(timeLeft(45 * MINUTE)).toBe('45 min');
    expect(timeLeft(2 * HOUR + 10 * MINUTE)).toBe('2 h 10 min');
    expect(timeLeft(3 * HOUR)).toBe('3 h');
    expect(timeLeft(2 * HOUR + 59.8 * MINUTE)).toBe('3 h');
    expect(timeLeft(DAY + 4 * HOUR)).toBe('1 d 4 h');
    expect(timeLeft(2 * DAY)).toBe('2 d');
  });

  test('when it resets: today by the clock, another day with its weekday', () => {
    expect(resetText(AT_TWO, NOW, 'en-GB')).toBe('resets in 2 h 10 min (14:00)');
    expect(resetText(TUESDAY, NOW, 'en-GB')).toBe('resets in 3 d 21 h (Tue 09:00)');
    expect(resetText(NOW - MINUTE, NOW, 'en-GB')).toBe(USAGE.limits.resetPassed);
    expect(resetText(null, NOW)).toBeNull();
  });

  test('how old the read is', () => {
    expect(readText(NOW - 3 * MINUTE, NOW)).toBe('read 3 min ago');
    expect(readText(NOW - 10_000, NOW)).toBe('read just now');
  });

  test('rows: rounded shares, tones and resets', () => {
    expect(limitRows(response(), 'en-GB')).toEqual([
      {
        key: 'five_hour',
        label: '5-hour window',
        percent: 42,
        tone: 'normal',
        reset: 'resets in 2 h 10 min (14:00)',
      },
      {
        key: 'seven_day',
        label: 'Weekly, all models',
        percent: 63,
        tone: 'normal',
        reset: 'resets in 3 d 21 h (Tue 09:00)',
      },
      {
        key: 'model:Fable',
        label: 'Weekly, Fable',
        percent: 91,
        tone: 'warning',
        reset: 'resets in 3 d 21 h (Tue 09:00)',
      },
    ]);
  });

  test('the state in words when there are no rows', () => {
    const words = USAGE.limits.state;
    const none = { limits: null, checkedAt: null };
    expect(limitsState(response())).toBeNull();
    expect(limitsState(response({ ...none, reason: 'not-read' }))).toBe(words.notYet);
    expect(limitsState(response({ ...none, reason: 'not-a-subscription' }))).toBe(
      words.notSubscription,
    );
    expect(limitsState(response({ ...none, reason: 'no-login' }))).toBe(words.noLogin);
    expect(limitsState(response({ ...none, reason: 'unsupported' }))).toBe(words.unsupported);
    expect(limitsState(response({ ...none, reason: 'unavailable' }))).toBe(words.unavailable);
    expect(limitsState(response({ reason: 'off' }))).toBe(words.off);
    expect(limitsState(response({ limits: { readAt: NOW, windows: [] } }))).toBe(words.none);
  });

  test('the one-line summary: the highest window at warnAt or past it, else nothing', () => {
    expect(limitsSummary(response())).toEqual({
      percent: 91,
      label: 'Weekly, Fable',
      tone: 'warning',
      text: 'Your plan: Weekly, Fable at 91%',
    });
    expect(limitsSummary(response({ warnAt: 95 }))).toBeNull();
    expect(limitsSummary(response({ reason: 'off' }))).toBeNull();
    expect(limitsSummary(response({ now: TUESDAY + MINUTE }))).toBeNull();
    expect(limitsSummary(undefined)).toBeNull();
  });
});
