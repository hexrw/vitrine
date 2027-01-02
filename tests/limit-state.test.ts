// How a subscription stands, in one word (src/shared/limit-state.ts, docs/usage.md "The state"): each
// state, the edges, which of two windows wins, and the words the page and the command share.
import { describe, expect, test } from 'bun:test';
import {
  fullestNow,
  limitStateOf,
  limitsOverviewOf,
  overviewWords,
  stateWhy,
  stateWord,
  usableNow,
  usableWords,
} from '../src/shared/limit-state.ts';
import { forecastOf } from '../src/shared/plan-forecast.ts';
import type { PlanLimitWindow } from '../src/shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const time = (at: number) => new Date(at).toISOString().slice(11, 16);

type Over = Partial<PlanLimitWindow>;
/** The 5-hour window, on an even pace with two and a half hours to go unless told otherwise. */
const five = (usedPercent: number, over: Over = {}): PlanLimitWindow => ({
  key: 'five_hour',
  kind: 'five-hour',
  label: '5-hour window',
  usedPercent,
  resetsAt: NOW + 2.5 * HOUR,
  ...over,
});
const week = (usedPercent: number, over: Over = {}): PlanLimitWindow => ({
  key: 'seven_day',
  kind: 'weekly',
  label: 'Weekly',
  usedPercent,
  resetsAt: NOW + 3.5 * DAY,
  ...over,
});
const model = (usedPercent: number, over: Over = {}): PlanLimitWindow => ({
  ...week(usedPercent, over),
  key: 'model:Fable',
  kind: 'weekly-model',
  label: 'Fable',
});

/** The state of these windows, read `age` ago, each with its forecast as the server gives it. */
function state(windows: PlanLimitWindow[], age = 3 * MINUTE, warnAt = 90) {
  const readAt = NOW - age;
  const all = windows.map((w) => ({
    forecast: forecastOf(w, w.readAt ?? readAt, undefined, NOW),
    ...w,
  }));
  return limitStateOf({ readAt, windows: all }, { warnAt, now: NOW });
}
const named = (...args: Parameters<typeof state>) => {
  const s = state(...args);
  return [s.name, s.window?.key ?? null];
};

describe('the state', () => {
  test('never read: no reading at all', () => {
    const s = limitStateOf(null, { warnAt: 90, now: NOW });
    expect(s).toEqual({ name: 'never', window: null, until: null });
    expect(stateWord(s, time)).toBe('Never read');
    expect(usableNow(s)).toBeNull();
  });

  test('fine: a fresh reading on an even pace', () => {
    const s = state([five(40), week(45)]);
    expect(s.name).toBe('fine');
    expect(stateWord(s, time)).toBe('Fine');
    expect(stateWhy(s)).toBeNull();
    expect(usableNow(s)).toBe(true);
  });

  test('ahead of pace: the 5-hour window runs out before its reset, or the week is 5 points ahead', () => {
    expect(named([five(70), week(45)])).toEqual(['ahead', 'five_hour']);
    expect(stateWhy(state([five(70), week(45)]))).toBe(
      'the 5-hour window runs out before it resets, at this rate',
    );
    // A week too little used to run out by its rate, told by its pace alone.
    const early = week(20, { forecast: { even: 14, ahead: 6, says: 'early', emptyAt: null } });
    expect(named([five(40), early])).toEqual(['ahead', 'seven_day']);
    expect(stateWhy(state([five(40), early]))).toBe(
      'the weekly limit is 6 points ahead of an even pace',
    );
    const even = week(18, { forecast: { even: 14, ahead: 4, says: 'early', emptyAt: null } });
    expect(named([five(40), even])[0]).toBe('fine');
  });

  test('nearly spent: from the warning share on, or when Claude Code itself warned', () => {
    expect(named([five(89), week(45)])).toEqual(['ahead', 'five_hour']);
    expect(named([five(90), week(45)])).toEqual(['nearly', 'five_hour']);
    expect(named([five(99.9), week(45)])).toEqual(['nearly', 'five_hour']);
    expect(named([five(40), week(45, { severity: 'warning' })])).toEqual(['nearly', 'seven_day']);
    // 0: only Claude Code's own warning.
    expect(named([five(95), week(45)], 0, 0)).toEqual(['ahead', 'five_hour']);
    expect(stateWhy(state([five(92), week(45)]))).toBe('the 5-hour window is at 92%');
    expect(usableNow(state([five(92)]))).toBe(true);
  });

  test('spent: at 100, or refused on, until the reset', () => {
    const s = state([five(100), week(45)]);
    expect(s).toMatchObject({ name: 'spent', until: NOW + 2.5 * HOUR });
    expect(stateWord(s, time)).toBe('Spent until 14:30');
    expect(stateWhy(s)).toBe('the 5-hour window is used up');
    expect(usableNow(s)).toBe(false);
    expect(named([five(97, { severity: 'critical' })])).toEqual(['spent', 'five_hour']);
    expect(stateWord(state([five(100, { resetsAt: null })]), time)).toBe('Spent');
  });

  test('reset: the reset has passed between the reading and now', () => {
    const s = state([five(97, { resetsAt: NOW - MINUTE }), week(45)], 30 * MINUTE);
    expect([s.name, s.window?.key]).toEqual(['reset', 'five_hour']);
    expect(stateWord(s, time)).toBe('Reset');
    expect(stateWhy(s)).toBe('the 5-hour window has reset since it was read');
    expect(usableNow(s)).toBe(true);
    // At the very moment of the reset it is one; a moment before it is not.
    expect(named([five(100, { resetsAt: NOW })])[0]).toBe('reset');
    expect(named([five(100, { resetsAt: NOW + 1 })])[0]).toBe('spent');
  });

  test('old reading: an hour for the 5-hour window, a day for the week', () => {
    expect(named([five(20), week(45)], HOUR)[0]).toBe('fine');
    expect(named([five(20), week(45)], HOUR + 1)).toEqual(['old', 'five_hour']);
    expect(usableNow(state([five(40)], 2 * HOUR))).toBeNull();
    // The 5-hour window has reset since; the week was read hours ago and still speaks.
    const past = five(40, { resetsAt: NOW - HOUR });
    expect(named([past, week(45)], 5 * HOUR)).toEqual(['reset', 'five_hour']);
    expect(named([past, week(45)], DAY + 1)).toEqual(['old', 'seven_day']);
    // A window an event updated since is as fresh as the event.
    expect(named([five(40, { readAt: NOW - MINUTE }), week(45)], 3 * HOUR)[0]).toBe('fine');
  });

  test('spent and nearly hold at any age until the reset: a share only grows', () => {
    expect(named([five(100), week(45)], 2 * HOUR)).toEqual(['spent', 'five_hour']);
    expect(named([five(40), week(93)], 30 * HOUR)).toEqual(['nearly', 'seven_day']);
    // With no reset known, only as long as the reading is fresh.
    expect(named([five(100, { resetsAt: null })], 2 * HOUR)).toEqual(['old', 'five_hour']);
  });

  test('a reading with no weekly part, and one with no window at all', () => {
    expect(named([five(40)])).toEqual(['fine', 'five_hour']);
    expect(named([])).toEqual(['fine', null]);
    expect(named([], 2 * HOUR)).toEqual(['old', null]);
  });

  test('two windows disagree: the worse one wins and is named', () => {
    expect(named([five(40), week(100)])).toEqual(['spent', 'seven_day']);
    expect(named([five(95), week(100)])).toEqual(['spent', 'seven_day']);
    expect(named([five(95), week(70)])).toEqual(['nearly', 'five_hour']);
    expect(named([five(40, { resetsAt: NOW - 1 }), week(70)])).toEqual(['ahead', 'seven_day']);
    // Both near: the fuller one. Both spent: the last to reset, since both must be back.
    expect(named([five(91), week(96)])).toEqual(['nearly', 'seven_day']);
    expect(state([five(100), week(100)]).until).toBe(NOW + 3.5 * DAY);
  });

  test('a model’s own week never says spent: the other models go on', () => {
    const s = state([five(40), week(45), model(100)]);
    expect([s.name, s.window?.key]).toEqual(['nearly', 'model:Fable']);
    expect(stateWhy(s)).toBe('the weekly limit for Fable is used up; the rest goes on');
    expect(usableNow(s)).toBe(true);
    expect(named([five(40), week(45), model(80)])[0]).toBe('fine');
  });
});

describe('all of them', () => {
  const o = { warnAt: 90, now: NOW };
  const account = (key: string, windows: PlanLimitWindow[], age = MINUTE) => ({
    key,
    readAt: NOW - age,
    windows,
  });

  test('how many, how many usable, the week together and the next reset', () => {
    const all = [
      account('ada@example.com', [five(100), week(60)]),
      account('ben@example.com', [five(10, { resetsAt: NOW + HOUR }), week(26)]),
    ];
    const overview = limitsOverviewOf(all, 0, o);
    expect(overview).toEqual({
      subscriptions: 2,
      usable: 1,
      unknown: 0,
      week: 43,
      weeks: 2,
      nextReset: NOW + HOUR,
    });
    expect(overviewWords(overview, time)).toBe(
      '2 subscriptions · 1 usable now · week 43% together · next reset 13:00',
    );
  });

  test('what is not known is said, and a reset that passed gives its share back', () => {
    const all = [
      account('ada@example.com', [five(40), week(60)], 3 * HOUR),
      account('ben@example.com', [
        five(90, { resetsAt: NOW - 1 }),
        week(80, { resetsAt: NOW - 1 }),
      ]),
    ];
    expect(overviewWords(limitsOverviewOf(all, 1, o), time)).toBe(
      '3 subscriptions · 1 usable now · 2 not known now · week 30% together · next reset 14:30',
    );
  });

  test('which of several can be used now and which comes back first, by name', () => {
    const named = (name: string, windows: PlanLimitWindow[] | null, age?: number) => ({
      name,
      used: fullestNow(windows ?? [], NOW),
      state: limitStateOf(windows && account(`${name}@example.com`, windows, age), o),
    });
    const fine = [five(20), week(20)];
    const spent = (hours: number) => [five(100, { resetsAt: NOW + hours * HOUR }), week(40)];
    const words = (...all: ReturnType<typeof named>[]) =>
      usableWords(all, time).join(' / ').replaceAll('\u00a0', ' ');
    expect(words(named('ada', spent(3)), named('ben', fine))).toBe(
      'Usable now: ben (20% used) / ada again from 15:00',
    );
    // The first to come back is named, whatever its place.
    expect(words(named('ada', spent(3)), named('ben', spent(1)))).toBe(
      'None usable now / ben again from 13:00',
    );
    expect(words(named('ada', spent(3)), named('ben', null))).toBe(
      'None known to be usable now / ada again from 15:00',
    );
    expect(words(named('ada', fine), named('ben', fine, 2 * DAY))).toBe(
      'Usable now: ada (20% used)',
    );
    expect(words(named('ada', [five(100, { resetsAt: null })]), named('ben', fine))).toBe(
      'Usable now: ben (20% used)',
    );
    const many = ['ben', 'cleo', 'dan', 'eve'].map((name) => named(name, fine));
    expect(words(named('ada', spent(3)), ...many.slice(0, 3))).toContain(
      'ben (20% used), cleo (20% used), dan (20% used) /',
    );
    expect(words(named('ada', spent(3)), ...many)).toContain(
      'ben (20% used), cleo (20% used), 2 more /',
    );
    // The one with the most room stands first; a model's own week says nothing of the others.
    const near = [five(20), week(91)];
    const model = [five(5), week(5), { ...week(95), kind: 'weekly-model' as const }];
    expect(words(named('ada', spent(3)), named('ben', near), named('cleo', model))).toBe(
      'Usable now: cleo (5% used), ben (91% used) / ada again from 15:00',
    );
    // Nothing to add to the overview: one, all of them, or none known.
    expect(words(named('ada', spent(3)))).toBe('');
    expect(words(named('ada', fine), named('ben', fine))).toBe('');
    expect(words(named('ada', null), named('ben', null))).toBe('');
  });

  test('one subscription', () => {
    const words = (windows: PlanLimitWindow[], age?: number) =>
      overviewWords(limitsOverviewOf([account('ada@example.com', windows, age)], 0, o), time);
    expect(words([five(40), week(45)])).toBe(
      '1 subscription · usable now · week 45% · next reset 14:30',
    );
    expect(words([five(100)])).toBe('1 subscription · spent · next reset 14:30');
    expect(words([five(0)], 2 * HOUR)).toBe('1 subscription · not known now');
    expect(overviewWords(limitsOverviewOf([], 1, o), time)).toBe('1 subscription · not known now');
  });
});
