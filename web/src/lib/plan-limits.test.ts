import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { PlanLimitsAccount, PlanLimitsResponse, PlanLimitWindow } from '@shared/types';
import { setTimePrefs } from './format';
import { USAGE } from './glossary-usage';
import {
  accountLabel,
  accountName,
  accountRows,
  accountsOf,
  activeLine,
  askedLine,
  fromLine,
  heldNote,
  limitsMark,
  limitsState,
  limitsSummary,
  missingLine,
  overviewLine,
  resetText,
  subscriptionsOf,
  timeLeft,
  toneOf,
  usableLines,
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

  test('rows: rounded shares, tones and resets', () => {
    expect(accountRows({ windows: response().limits?.windows ?? [] }, 90, NOW, 'en-GB')).toEqual([
      {
        key: 'five_hour',
        kind: 'five-hour',
        label: '5-hour window',
        percent: 42,
        tone: 'normal',
        level: 'ok',
        reset: 'resets in 2 h 10 min (14:00)',
        even: null,
        forecast: null,
      },
      {
        key: 'seven_day',
        kind: 'weekly',
        label: 'Weekly, all models',
        percent: 63,
        tone: 'normal',
        level: 'ok',
        reset: 'resets in 3 d 21 h (Tue 09:00)',
        even: null,
        forecast: null,
      },
      {
        key: 'model:Fable',
        kind: 'weekly-model',
        label: 'Weekly, Fable',
        percent: 91,
        tone: 'warning',
        level: 'spent',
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
    const rows = accountRows(account, 90, NOW, 'en-GB');
    expect(rows.map((r) => [r.even, r.forecast])).toEqual([
      [57, 'At this rate spent at 13:20, 40 min before it resets'],
      [45, 'Lasts to the reset at this rate; 18 points ahead of an even pace'],
      [null, null],
    ]);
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
      level: 'near',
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

  test('an older server’s answer: its limits are the one account', () => {
    const old = response();
    expect(accountsOf(old)).toHaveLength(1);
    expect(accountsOf(old)[0]).toMatchObject({ key: 'unknown', active: true, source: 'sdk' });
    expect(accountsOf(response({ limits: null }))).toEqual([]);
    // Nothing it does not say is made up.
    expect(subscriptionsOf(old).map((s) => [s.name, s.active])).toEqual([
      ['Unknown account', 'active now'],
    ]);
    expect(fromLine(old)).toBeNull();
  });

  test('a card each: the active one, one from the file, one never read', () => {
    const spent = win({ usedPercent: 100 });
    const r = response({
      accounts: [
        account({ windows: [spent] }),
        account({
          key: 'grace@example.com',
          label: 'gr…@example.com',
          active: false,
          plan: null,
          readAt: NOW - 6 * MINUTE,
          windows: [win({ usedPercent: 10 })],
          source: 'file',
        }),
      ],
      unread: [{ key: 'lin@example.org', label: 'li…@example.org' }],
      activeReadAt: NOW - 3 * MINUTE,
    });
    const [ada, grace, lin] = subscriptionsOf(r, 'en-GB');
    expect(ada).toMatchObject({
      name: 'ad…@example.com',
      plan: 'Max',
      active: 'active now',
      word: 'Spent until 14:00',
      why: 'The 5-hour window is used up',
      shape: 'failed',
      tone: 'critical',
      source: 'Read 3 min ago by Claude Code',
      forgettable: false,
    });
    expect(grace).toMatchObject({
      plan: null,
      active: null,
      word: 'Fine',
      why: null,
      shape: 'done',
      tone: 'normal',
      source: 'From the account switcher’s file, 6 min ago',
      forgettable: true,
    });
    expect(lin).toMatchObject({ word: 'Never read', rows: [], forgettable: false });
    expect(lin?.source).toContain('Log in to Claude Code as it once');
    // Within a part no line breaks.
    expect(overviewLine(r, 'en-GB')).toContain('next\u00a0reset\u00a014:00');
    expect(overviewLine(r, 'en-GB')?.replaceAll('\u00a0', ' ')).toBe(
      '3 subscriptions · 1 usable now · 1 not known now · next reset 14:00',
    );
    const off = { ...r, reason: 'off' as const };
    expect([subscriptionsOf(off), overviewLine(off)]).toEqual([[], null]);
    expect(overviewLine(response({ limits: null }))).toBeNull();
  });

  test('which one Claude Code uses and how it stands, also while all can be used', () => {
    const week = win({ key: 'seven_day', kind: 'weekly', usedPercent: 31 });
    const r = response({
      accounts: [
        account({ windows: [week, win({ usedPercent: 42 })] }),
        account({ key: 'grace@example.com', label: 'gr…@example.com', active: false }),
      ],
      activeReadAt: NOW - 3 * MINUTE,
    });
    expect(usableLines(r, 'en-GB')).toEqual([]);
    expect(activeLine(r, 'en-GB')).toMatchObject({
      title: 'Claude Code uses ad…@example.com',
      stands: 'Fine: 5-hour window 42%, week 31%',
      of: { key: 'ada@example.com', level: 'ok' },
    });
    // An hour on it may be logged in as another, and the figures are old.
    const later = activeLine({ ...r, now: NOW + 2 * 60 * MINUTE }, 'en-GB');
    expect(later?.title).toBe('Claude Code last used ad…@example.com');
    expect(activeLine(response({ reason: 'off' }))).toBeNull();
    expect(activeLine(response({ limits: null }))).toBeNull();
  });

  test('three steps of colour: within, close, nearly spent or over; none for an old reading', () => {
    const level = (w: Partial<PlanLimitWindow>, readAt = NOW) =>
      accountRows(account({ readAt, windows: [win(w)] }), 90, NOW, 'en-GB')[0]?.level;
    const early = { even: 60, ahead: 20, says: 'runs-out' as const, emptyAt: NOW + MINUTE };
    expect(level({ usedPercent: 40 })).toBe('ok');
    expect(level({ usedPercent: 80, forecast: early })).toBe('near');
    expect(level({ usedPercent: 93 })).toBe('spent');
    expect(level({ usedPercent: 100 })).toBe('spent');
    expect(level({ usedPercent: 40 }, NOW - 2 * 60 * MINUTE)).toBeNull();
  });

  test('the page’s clock moves on between two answers: old, then reset', () => {
    const r = response({ accounts: [account({})], activeReadAt: NOW - 3 * MINUTE });
    const at = (now: number) => subscriptionsOf({ ...r, now })[0];
    expect(at(NOW)?.active).toBe('active now');
    expect(at(NOW + 2 * HOUR)).toMatchObject({
      word: 'Old reading',
      active: 'active when last read',
      shape: 'asleep',
    });
    expect(at(AT_TWO + MINUTE)).toMatchObject({ word: 'Reset', shape: 'idle' });
  });

  test('near its limit is no wait for the owner: its own mark, its share for the order', () => {
    const r = response({
      accounts: [
        account({
          windows: [win({ usedPercent: 92 }), win({ kind: 'weekly-model', usedPercent: 99 })],
        }),
      ],
    });
    expect(subscriptionsOf(r)[0]).toMatchObject({
      word: 'Nearly spent',
      shape: 'elsewhere',
      tone: 'warning',
      used: 92,
    });
  });

  test('what is missing: the last read failed, or nobody said which one is active', () => {
    expect(missingLine(response())).toBeNull();
    expect(missingLine(response({ reason: 'unavailable' }))).toBe(USAGE.limits.lastFailed);
    const fromFile = { limits: null, accounts: [account({ active: false, source: 'file' })] };
    expect(missingLine(response({ ...fromFile, reason: 'not-read' }))).toBe(
      USAGE.limits.activeUnknown,
    );
    expect(missingLine(response({ ...fromFile, reason: 'no-login' }))).toBe(
      USAGE.limits.state.noLogin,
    );
    expect(missingLine(response({ reason: 'off' }))).toBe(USAGE.limits.state.off);
  });

  test('when it was asked, and where the others come from', () => {
    expect(askedLine(response())).toBe('Asked Claude Code at 11:47; again from 11:52');
    expect(askedLine(response({ nextReadAt: NOW }))).toBe('Asked Claude Code at 11:47');
    expect(askedLine(response({ checkedAt: null }))).toBeNull();
    const words = USAGE.limits.from;
    const path = '~/switcher/usage.json';
    expect(fromLine(response({ accountsFrom: null }))).toBe(words.none);
    const two = [account({}), account({ key: 'grace@example.com', active: false })];
    expect(fromLine(response({ accountsFrom: null, accounts: two }))).toBe(words.kept);
    expect(fromLine(response({ accountsFrom: null, limits: null }))).toBeNull();
    expect(fromLine(response({ accountsFrom: { path, found: true } }))).toBe(words.found(path));
    expect(fromLine(response({ accountsFrom: { path, found: false } }))).toBe(words.named(path));
    expect(
      fromLine(response({ accountsFrom: { path, found: false }, accountsFileProblem: 'no' })),
    ).toBe(words.problem(path, 'no'));
  });

  test('an account’s rows: a window reset since shows 0% and says so', () => {
    const rows = accountRows(account({}), 90, AT_TWO + MINUTE);
    expect(rows.map((r) => [r.key, r.percent, r.tone, r.reset])).toEqual([
      ['five_hour', 0, 'normal', USAGE.limits.resetPassed],
      ['seven_day', 50, 'normal', resetText(TUESDAY, AT_TWO + MINUTE)],
    ]);
  });
});
