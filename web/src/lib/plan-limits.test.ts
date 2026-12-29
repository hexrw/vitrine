import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { PlanLimitsAccount, PlanLimitsResponse, PlanLimitWindow } from '@shared/types';
import { setTimePrefs } from './format';
import { USAGE } from './glossary-usage';
import {
  accountFolds,
  accountLabel,
  accountLine,
  accountName,
  accountRows,
  accountsOf,
  combinedWeekly,
  foldedLimits,
  heldNote,
  isStale,
  limitRows,
  limitsMark,
  limitsState,
  limitsSummary,
  readText,
  resetText,
  STALE_AFTER,
  severalAccounts,
  timeLeft,
  toneOf,
  weeklyLine,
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
    setTimePrefs({ timeFormat: '12h', dateFormat: 'd MMM yyyy' });
    expect(resetText(TUESDAY, NOW, 'de-DE')).toBe('resets in 3 d 21 h (Tue 9:00 AM)');
    setTimePrefs({ timeFormat: '24h' });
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
        even: null,
        forecast: null,
      },
      {
        key: 'seven_day',
        label: 'Weekly, all models',
        percent: 63,
        tone: 'normal',
        reset: 'resets in 3 d 21 h (Tue 09:00)',
        even: null,
        forecast: null,
      },
      {
        key: 'model:Fable',
        label: 'Weekly, Fable',
        percent: 91,
        tone: 'warning',
        reset: 'resets in 3 d 21 h (Tue 09:00)',
        even: null,
        forecast: null,
      },
    ]);
  });

  test('at this rate: the mark of an even use, when it runs out, the week’s pace', () => {
    const five = {
      even: 57,
      ahead: 5,
      says: 'runs-out' as const,
      emptyAt: AT_TWO - 40 * MINUTE,
    };
    const week = { even: 45, ahead: 18, says: 'lasts' as const, emptyAt: null };
    const base = response();
    const windows = (base.limits?.windows ?? []).map((w) => ({
      ...w,
      forecast: w.kind === 'five-hour' ? five : w.kind === 'weekly' ? week : null,
    }));
    const account = {
      key: 'ada@example.com',
      label: null,
      active: true,
      readAt: NOW,
      plan: null,
      windows,
      source: 'sdk' as const,
    };
    const rows = limitRows({ ...base, accounts: [account] }, 'en-GB');
    expect(rows.map((r) => [r.even, r.forecast])).toEqual([
      [57, 'At this rate spent at 13:20, 40 min before it resets'],
      [45, 'Lasts to the reset at this rate; 18 points ahead of an even pace'],
      [null, null],
    ]);
    expect(accountRows(account, 90, NOW, 'en-GB')[0]).toMatchObject({ even: 57 });
    // Past the reset the old figure says nothing.
    expect(accountRows(account, 90, AT_TWO, 'en-GB')[0]).toMatchObject({
      even: null,
      forecast: null,
    });
  });

  test('the rail’s mark: near the limit, or running out with half of it used', () => {
    const runsOut = { even: 30, ahead: 25, says: 'runs-out' as const, emptyAt: NOW + HOUR };
    const at = (usedPercent: number) => {
      const windows = [win({ usedPercent, forecast: runsOut })];
      const limits = { readAt: NOW, windows };
      const account = { key: 'a', label: null, active: true, readAt: NOW, plan: null, windows };
      return limitsMark(response({ limits, accounts: [{ ...account, source: 'sdk' }] }));
    };
    expect(at(55)).toEqual({
      percent: 55,
      tone: 'warning',
      text: 'Your plan: 5-hour window at 55%. At this rate spent at 12:50, 1 h 10 min before it resets',
    });
    expect(at(40)).toBeNull();
    expect(limitsMark(response({ reason: 'off' }))).toBeNull();
    expect(limitsMark(undefined)).toBeNull();
  });

  test('work that waits for the plan, until when', () => {
    const held = {
      why: 'plan-share' as const,
      about: 'five-hour' as const,
      until: AT_TWO,
      left: 12,
      ahead: null,
    };
    expect(heldNote(response({ held }), 'en-GB')).toContain('wait until 14:00');
    expect(heldNote(response({ held, now: AT_TWO }))).toBeNull();
    expect(heldNote(response())).toBeNull();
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

describe('several accounts', () => {
  const account = (over: Partial<PlanLimitsAccount>): PlanLimitsAccount => ({
    key: 'ada@example.com',
    label: 'ad…@example.com',
    active: true,
    readAt: NOW - 3 * MINUTE,
    plan: 'max',
    windows: [
      win({ usedPercent: 50 }),
      win({
        key: 'seven_day',
        kind: 'weekly',
        label: 'Weekly',
        usedPercent: 50,
        resetsAt: TUESDAY,
      }),
    ],
    source: 'sdk',
    ...over,
  });

  test('the label: the organization’s name, else the e-mail shortened', () => {
    expect(accountLabel({ email: 'ada@example.com' })).toBe('ad…@example.com');
    expect(accountLabel({ email: 'a@example.com' })).toBe('a…@example.com');
    expect(accountLabel({ email: 'ada@example.com', organization: 'Example Labs' })).toBe(
      'Example Labs',
    );
    // A personal organization named after its e-mail shows the e-mail shortened.
    expect(
      accountLabel({ email: 'ada@example.com', organization: 'ada@example.com’s Organization' }),
    ).toBe('ad…@example.com');
    expect(accountLabel({ organization: "ada@example.com's Organization" })).toBe(
      'ad…@example.com',
    );
    expect(accountLabel({ email: 'not an e-mail' })).toBeNull();
    expect(accountLabel({})).toBeNull();
    expect(accountName({ label: null })).toBe(USAGE.limits.accounts.unknown);
  });

  test('one account: the block as before, no line across accounts', () => {
    // An older server's answer, without accounts: its limits are the one account.
    const old = response();
    expect(severalAccounts(old)).toBe(false);
    expect(accountsOf(old)).toHaveLength(1);
    expect(accountsOf(old)[0]).toMatchObject({ key: 'unknown', active: true, source: 'sdk' });
    expect(combinedWeekly(old)).toBeNull();
    const one = response({ accounts: [account({})] });
    expect(severalAccounts(one)).toBe(false);
    expect(combinedWeekly(one)).toBeNull();
    expect(limitRows(one)).toEqual(limitRows(old));
    expect(accountsOf(response({ limits: null }))).toEqual([]);
  });

  test('the line across accounts: the mean weekly share, a reset week counting as 0', () => {
    const several = response({
      accounts: [
        account({}),
        account({
          key: 'grace@example.com',
          label: 'gr…@example.com',
          active: false,
          windows: [
            win({
              key: 'seven_day',
              kind: 'weekly',
              label: 'Weekly',
              usedPercent: 32,
              resetsAt: TUESDAY,
            }),
          ],
          source: 'file',
        }),
        account({ key: 'unknown', label: null, active: false }),
      ],
    });
    expect(severalAccounts(several)).toBe(true);
    expect(combinedWeekly(several)).toEqual({
      count: 2,
      percent: 41,
      text: 'Weekly, across 2 accounts: 41% used',
    });
    // Both weeks have reset since: each counts as 0.
    expect(combinedWeekly({ ...several, now: TUESDAY + MINUTE })?.percent).toBe(0);
    expect(combinedWeekly(response({ reason: 'off', accounts: several.accounts }))).toBeNull();
  });

  test('an account’s rows: a window reset since shows 0% and says so', () => {
    const rows = accountRows(account({}), 90, AT_TWO + MINUTE);
    expect(rows.map((r) => [r.key, r.percent, r.tone, r.reset])).toEqual([
      ['five_hour', 0, 'normal', USAGE.limits.resetPassed],
      ['seven_day', 50, 'normal', resetText(TUESDAY, AT_TWO + MINUTE)],
    ]);
  });
});

describe('the block folded to one line', () => {
  const old = NOW - 2 * DAY;
  const calm = [
    win({ usedPercent: 10 }),
    win({ key: 'seven_day', kind: 'weekly', label: 'Weekly', usedPercent: 41, resetsAt: TUESDAY }),
  ];
  const one = (readAt: number, windows = calm) =>
    response({ limits: { readAt, windows }, now: NOW });

  test('a reading is stale once a whole 5-hour window has passed since it', () => {
    expect(isStale(NOW - STALE_AFTER + 1, NOW)).toBe(false);
    expect(isStale(NOW - STALE_AFTER, NOW)).toBe(true);
  });

  test('a fresh reading starts open, a stale one folded, with its age and the weekly share', () => {
    expect(foldedLimits(one(NOW - 3 * MINUTE))?.folded).toBe(false);
    expect(foldedLimits(one(old))).toEqual({
      folded: true,
      readAt: old,
      text: 'Weekly, all models: 41% used',
      tone: 'normal',
    });
  });

  test('a limit near its end stays open however old the read; no reading and off fold nothing', () => {
    const near = calm.map((w) => (w.kind === 'weekly' ? { ...w, usedPercent: 97 } : w));
    expect(foldedLimits(one(old, near))).toMatchObject({
      folded: false,
      text: 'Weekly, all models: 97% used',
      tone: 'warning',
    });
    expect(foldedLimits(response({ limits: null }))).toBeNull();
    expect(foldedLimits({ ...one(old), reason: 'off' })).toBeNull();
  });

  test('with several accounts the newest reading decides, and the share is theirs together', () => {
    const account = (key: string, readAt: number, usedPercent: number): PlanLimitsAccount => ({
      key,
      label: key,
      active: key === 'ada@example.com',
      readAt,
      plan: 'max',
      windows: calm.map((w) => (w.kind === 'weekly' ? { ...w, usedPercent } : w)),
      source: 'sdk',
    });
    const both = (first: number) => ({
      ...one(first),
      accounts: [account('ada@example.com', first, 40), account('ben@example.com', old, 60)],
    });
    expect(foldedLimits(both(NOW - MINUTE))?.folded).toBe(false);
    expect(foldedLimits(both(old))).toMatchObject({
      folded: true,
      text: 'Weekly, across 2 accounts: 50% used',
    });
  });

  test('a limit near its end on another account opens the block and that account', () => {
    const account = (
      key: string,
      readAt: number,
      windows: PlanLimitWindow[],
    ): PlanLimitsAccount => ({
      key,
      label: key,
      active: key === 'ada@example.com',
      readAt,
      plan: 'max',
      windows,
      source: 'sdk',
    });
    const opus = win({
      key: 'model:Fable',
      kind: 'weekly-model',
      label: 'Fable',
      usedPercent: 98,
      resetsAt: TUESDAY,
    });
    const ada = account('ada@example.com', old, calm);
    const ben = account('ben@example.com', old, [...calm, opus]);
    const r = { ...one(old), accounts: [ada, ben] };
    expect(foldedLimits(r)).toMatchObject({ folded: false, tone: 'warning' });
    expect(foldedLimits(r)?.text).toStartWith('ben@example.com · ');
    expect(foldedLimits(r)?.text).toEndWith(': 98% used');
    expect(accountFolds(ada, r.warnAt, NOW)).toBe(true);
    expect(accountFolds(ben, r.warnAt, NOW)).toBe(false);
    expect(accountLine(ben, r.warnAt, NOW)?.tone).toBe('warning');
    // Once it has reset, its old share warns of nothing.
    const reset = account('ben@example.com', old, [...calm, { ...opus, resetsAt: NOW - MINUTE }]);
    expect(accountFolds(reset, r.warnAt, NOW)).toBe(true);
    expect(accountLine(reset, r.warnAt, NOW)?.text).toBe('Weekly, all models: 41% used');
  });

  test('an account with no weekly window has no line', () => {
    expect(weeklyLine({ windows: [win({})] }, NOW)).toBeNull();
  });
});
