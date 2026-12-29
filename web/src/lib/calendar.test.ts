// The calendar's logic against fixed dates in a named zone with daylight saving: the month's grid,
// the time grid's placing, what each layer contributes, the arrow keys' focus, the period's title.
process.env.TZ = 'Europe/Prague';

import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  ReminderEntry,
  RoutineCalendarItem,
  TodoItem,
  WakeUpView,
} from '@shared/types';
import {
  type CalendarItem,
  calendarItems,
  dayOf,
  expiryItems,
  fitLines,
  itemsOnDay,
  LAYERS,
  monthGrid,
  moveFocus,
  periodTitle,
  placeBand,
  placeDay,
  reminderItems,
  routineRunItems,
  shiftAnchor,
  slotTime,
  viewDays,
  wakeUpItems,
} from './calendar';

const L = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();
const HOUR = 3_600_000;
const keys = (days: { key: string }[]) => days.map((d) => d.key);

describe('the month grid', () => {
  test('December 2026 from Monday: five weeks, the neighbours dimmed', () => {
    const weeks = monthGrid(2026, 11, 1);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]?.[0]).toMatchObject({ key: '2026-11-30', inMonth: false });
    expect(weeks[0]?.[1]).toMatchObject({ key: '2026-12-01', inMonth: true });
    expect(weeks[4]?.[6]).toMatchObject({ key: '2027-01-03', inMonth: false });
  });

  test('December 2026 from Sunday', () => {
    const weeks = monthGrid(2026, 11, 0);
    expect(weeks[0]?.[0]?.key).toBe('2026-11-29');
    expect(weeks[0]?.[0]?.weekday).toBe(0);
    expect(weeks.at(-1)?.[6]?.key).toBe('2027-01-02');
  });

  test('a month starting on the week’s last day takes six weeks', () => {
    // 1 Nov 2026 is a Sunday; 1 Jan 2028 a Saturday.
    const nov = monthGrid(2026, 10, 1);
    expect(nov).toHaveLength(6);
    expect(nov[0]?.filter((d) => d.inMonth).map((d) => d.key)).toEqual(['2026-11-01']);
    const jan = monthGrid(2028, 0, 0);
    expect(jan).toHaveLength(6);
    expect(jan[0]?.[6]).toMatchObject({ key: '2028-01-01', inMonth: true });
  });

  test('February in a leap year has its 29th; February 2027 from Monday is four weeks', () => {
    const leap = monthGrid(2028, 1, 1).flat();
    expect(leap.filter((d) => d.inMonth)).toHaveLength(29);
    expect(leap.find((d) => d.key === '2028-02-29')?.inMonth).toBe(true);
    expect(monthGrid(2027, 1, 1)).toHaveLength(4);
  });

  test('a daylight-saving change: every day once, each from midnight, 23 and 25 hour days', () => {
    // Prague: clocks go forward on 28 Mar 2027 and back on 31 Oct 2027.
    const march = monthGrid(2027, 2, 1).flat();
    expect(new Set(keys(march)).size).toBe(march.length);
    expect(march.every((d) => new Date(d.start).getHours() === 0)).toBe(true);
    const spring = march.find((d) => d.key === '2027-03-28');
    expect(spring && spring.end - spring.start).toBe(23 * HOUR);
    const october = monthGrid(2027, 9, 1).flat();
    const autumn = october.find((d) => d.key === '2027-10-31');
    expect(autumn && autumn.end - autumn.start).toBe(25 * HOUR);
    for (let i = 1; i < october.length; i++) {
      expect(october[i]?.start).toBe(october[i - 1]?.end as number);
    }
  });
});

describe('the days a view shows and its steps', () => {
  const wed = L(2026, 12, 16, 15);
  test('week, three days on a phone, day', () => {
    expect(keys(viewDays('week', wed, 1, false))).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(keys(viewDays('week', wed, 0, false))[0]).toBe('2026-12-13');
    expect(keys(viewDays('week', wed, 1, true))).toEqual([
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
    ]);
    expect(keys(viewDays('day', wed, 1, false))).toEqual(['2026-12-16']);
  });

  test('previous and next move by the view’s period; a month keeps the day where it can', () => {
    const day = (ms: number) => dayOf(ms).key;
    expect(day(shiftAnchor('month', L(2027, 1, 31), 1, false))).toBe('2027-02-28');
    expect(day(shiftAnchor('month', L(2026, 12, 16), -1, false))).toBe('2026-11-16');
    expect(day(shiftAnchor('week', wed, 1, false))).toBe('2026-12-23');
    expect(day(shiftAnchor('week', wed, 1, true))).toBe('2026-12-19');
    expect(day(shiftAnchor('day', L(2027, 3, 27), 1, false))).toBe('2027-03-28');
  });

  test('a slot is a half hour from the day’s midnight, by the wall clock', () => {
    expect(slotTime(dayOf(L(2027, 3, 28)), 20)).toBe(L(2027, 3, 28, 10));
    expect(slotTime(dayOf(L(2026, 12, 16)), 29)).toBe(L(2026, 12, 16, 14, 30));
  });
});

function item(over: Partial<CalendarItem> & { start: number }): CalendarItem {
  return {
    id: `i-${over.start}-${over.end ?? 0}`,
    layer: 'reminders',
    title: 'x',
    end: null,
    allDay: false,
    overdue: false,
    projected: false,
    ref: { kind: 'todo', id: 'a' },
    ...over,
  };
}

describe('placing entries in the time grid', () => {
  const wed = dayOf(L(2026, 12, 16));

  test('overlapping entries sit side by side; a separate one takes the full width', () => {
    const a = item({ id: 'a', start: L(2026, 12, 16, 9), end: L(2026, 12, 16, 10) });
    const b = item({ id: 'b', start: L(2026, 12, 16, 9, 30), end: L(2026, 12, 16, 10, 30) });
    const c = item({ id: 'c', start: L(2026, 12, 16, 11), end: L(2026, 12, 16, 12) });
    const placed = placeDay([c, b, a], wed);
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]));
    expect(by.a).toMatchObject({ top: 540, height: 60, col: 0, cols: 2 });
    expect(by.b).toMatchObject({ top: 570, height: 60, col: 1, cols: 2 });
    expect(by.c).toMatchObject({ top: 660, col: 0, cols: 1 });
  });

  test('a column frees up for a later entry of the same group', () => {
    const a = item({ id: 'a', start: L(2026, 12, 16, 9), end: L(2026, 12, 16, 12) });
    const b = item({ id: 'b', start: L(2026, 12, 16, 9), end: L(2026, 12, 16, 10) });
    const c = item({ id: 'c', start: L(2026, 12, 16, 10), end: L(2026, 12, 16, 11) });
    const by = Object.fromEntries(placeDay([a, b, c], wed).map((p) => [p.item.id, p]));
    expect([by.a?.col, by.b?.col, by.c?.col]).toEqual([0, 1, 1]);
    expect(by.c?.cols).toBe(2);
  });

  test('a moment takes half an hour', () => {
    const [p] = placeDay([item({ start: L(2026, 12, 16, 14) })], wed);
    expect(p).toMatchObject({ top: 840, height: 30 });
  });

  test('an entry crossing midnight shows on both days, cut at the edge', () => {
    const late = item({ start: L(2026, 12, 16, 23), end: L(2026, 12, 17, 1) });
    expect(placeDay([late], wed)[0]).toMatchObject({ top: 1380, height: 60, endsAfter: true });
    expect(placeDay([late], dayOf(L(2026, 12, 17)))[0]).toMatchObject({
      top: 0,
      height: 60,
      startsBefore: true,
    });
  });

  test('all-day entries and those of a day or more go to the band, not the grid', () => {
    const allDay = item({ start: L(2026, 12, 16), allDay: true });
    const long = item({ start: L(2026, 12, 16, 10), end: L(2026, 12, 17, 10) });
    expect(placeDay([allDay, long], wed)).toEqual([]);
  });

  test('the band: spans across the week’s days, in rows that do not collide', () => {
    const week = viewDays('week', L(2026, 12, 16), 1, false);
    const single = item({ id: 'single', start: L(2026, 12, 16), allDay: true });
    const span = item({ id: 'span', start: L(2026, 12, 15), end: L(2026, 12, 18), allDay: true });
    const trip = item({ id: 'trip', start: L(2026, 12, 19, 10), end: L(2026, 12, 22, 10) });
    const before = item({
      id: 'before',
      start: L(2026, 12, 12),
      end: L(2026, 12, 15),
      allDay: true,
    });
    const { placed, rows } = placeBand([single, span, trip, before], week);
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]));
    expect(by.span).toMatchObject({ startCol: 1, span: 3, row: 0 });
    expect(by.single).toMatchObject({ startCol: 2, span: 1, row: 1 });
    expect(by.trip).toMatchObject({ startCol: 5, span: 2, endsAfter: true });
    expect(by.before).toMatchObject({ startCol: 0, span: 1, startsBefore: true, row: 0 });
    expect(rows).toBe(2);
  });

  test('a month day lists the day’s entries, all-day first; a full cell says how many more', () => {
    const wedItems = [
      item({ id: 'late', start: L(2026, 12, 16, 18) }),
      item({ id: 'all', start: L(2026, 12, 16), allDay: true }),
      item({ id: 'early', start: L(2026, 12, 16, 8) }),
      item({ id: 'other', start: L(2026, 12, 17, 8) }),
    ];
    expect(itemsOnDay(wedItems, wed).map((i) => i.id)).toEqual(['all', 'early', 'late']);
    expect(fitLines([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], more: 0 });
    expect(fitLines([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2], more: 3 });
  });
});

function entry(over: Partial<ReminderEntry>): ReminderEntry {
  return {
    id: 'm-1:0',
    reminderId: 'm-1',
    kind: 'reminder',
    title: 'Review the notes',
    notes: null,
    at: L(2026, 12, 17, 9),
    end: null,
    allDay: false,
    state: 'upcoming',
    nextAt: null,
    snoozedUntil: null,
    late: null,
    firedAt: null,
    repeat: null,
    notifyBeforeMs: null,
    links: { sessionId: null, hostedId: null, sessionTitle: null, projectId: null, url: null },
    createdBy: 'owner',
    createdByTitle: null,
    ...over,
  };
}

describe('what each layer contributes', () => {
  const from = L(2026, 12, 14);
  const to = L(2026, 12, 21);
  const tz = 'Europe/Prague';

  test('reminders and events: each in range, repeats ahead, overdue marked, cancelled left out', () => {
    const daily = entry({ repeat: { unit: 'day', n: 1 } });
    const event = entry({
      id: 'm-2:1',
      reminderId: 'm-2',
      kind: 'event',
      title: 'Release window',
      at: L(2026, 12, 18, 14),
      end: L(2026, 12, 18, 16),
    });
    const overdue = entry({ id: 'm-3:1', reminderId: 'm-3', at: L(2026, 12, 15, 9), state: 'due' });
    const gone = entry({ id: 'm-4:1', reminderId: 'm-4', state: 'cancelled' });
    const snoozed = entry({
      id: 'm-5:1',
      reminderId: 'm-5',
      at: L(2026, 12, 15, 9),
      state: 'snoozed',
      snoozedUntil: L(2026, 12, 16, 10),
    });
    const far = entry({ id: 'm-6:1', reminderId: 'm-6', at: L(2027, 1, 5, 9) });
    const items = reminderItems([daily, event, overdue, gone, snoozed, far], from, to, tz);
    const notes = items.filter((i) => i.title === 'Review the notes');
    expect(notes.map((i) => [dayOf(i.start).key, i.projected])).toEqual([
      ['2026-12-15', false],
      ['2026-12-16', false],
      ['2026-12-17', false],
      ['2026-12-18', true],
      ['2026-12-19', true],
      ['2026-12-20', true],
    ]);
    expect(notes[0]?.overdue).toBe(true);
    expect(notes[1]?.start).toBe(L(2026, 12, 16, 10));
    expect(items.find((i) => i.title === 'Release window')).toMatchObject({
      start: L(2026, 12, 18, 14),
      end: L(2026, 12, 18, 16),
      ref: { kind: 'reminder' },
    });
    expect(items.some((i) => i.id.startsWith('m-4'))).toBe(false);
  });

  test('wake-ups: each pending one in range, opening its session', () => {
    const wake = (id: string, at: number) => ({ id, at, note: 'check the deploy' }) as WakeUpView;
    const session = {
      id: 'h-1',
      title: 'Deploy check',
      cwd: '/x/shop',
      wakeUps: [wake('w-1', L(2026, 12, 16, 14)), wake('w-2', L(2027, 1, 2, 9))],
    } as HostedSession;
    expect(wakeUpItems([session], from, to)).toEqual([
      expect.objectContaining({
        id: 'w-1',
        layer: 'wakeUps',
        title: 'Deploy check',
        start: L(2026, 12, 16, 14),
        ref: { kind: 'session', hostedId: 'h-1' },
        note: 'check the deploy',
      }),
    ]);
    // One that waits for something stands at its last moment, and says so.
    const waits = { for: 'run 77 to end', result: null } as WakeUpView['waits'];
    const waiting = { ...wake('w-3', L(2026, 12, 16, 14)), waits } as WakeUpView;
    expect(wakeUpItems([{ ...session, wakeUps: [waiting] }], from, to)[0]?.note).toBe(
      'Waits for run 77 to end until now at the latest: check the deploy',
    );
  });

  test('routine runs: past ones with their outcome, coming ones from the rule, each opening its routine', () => {
    const run = (over: Partial<RoutineCalendarItem>): RoutineCalendarItem => ({
      id: 'run-1',
      routineId: 'r-1',
      name: 'Daily review',
      action: 'start',
      start: L(2026, 12, 15, 9),
      end: L(2026, 12, 15, 9, 40),
      outcome: 'done',
      projected: false,
      hostedId: 'h-1',
      sessionId: 's-1',
      ...over,
    });
    const items = routineRunItems(
      [
        run({
          id: 'r-1:coming',
          start: L(2026, 12, 18, 9),
          end: null,
          outcome: null,
          projected: true,
        }),
        run({}),
        run({
          id: 'run-2',
          start: L(2026, 12, 16, 9),
          end: L(2026, 12, 16, 9, 5),
          outcome: 'failed',
        }),
        run({ id: 'run-3', start: L(2026, 12, 17, 9), end: null, outcome: 'running' }),
        run({ id: 'run-old', start: L(2026, 11, 2, 9), end: L(2026, 11, 2, 10) }),
      ],
      from,
      to,
    );
    expect(items.map((i) => [i.id, i.note, i.projected, i.failed])).toEqual([
      ['routine:run-1', 'Done', false, false],
      ['routine:run-2', 'Failed', false, true],
      ['routine:run-3', 'Running', false, false],
      ['routine:r-1:coming', null, true, false],
    ]);
    expect(items[0]).toEqual(
      expect.objectContaining({
        layer: 'routineRuns',
        title: 'Daily review',
        start: L(2026, 12, 15, 9),
        end: L(2026, 12, 15, 9, 40),
        allDay: false,
        overdue: false,
        ref: { kind: 'routine', routineId: 'r-1' },
      }),
    );
    // Still running and coming: moments.
    expect(items[2]?.end).toBeNull();
    expect(items[3]?.end).toBeNull();
  });

  test('action items’ expiry: open actions as all-day marks; closed ones and questions left out', () => {
    const todo = (id: string, kind: 'action' | 'question', expiresAt: number | null) =>
      ({ record: { id, kind, text: `Do ${id}` }, expiresAt }) as TodoItem;
    const items = expiryItems(
      [
        todo('a1', 'action', L(2026, 12, 18, 7)),
        todo('a2', 'action', null),
        todo('q1', 'question', L(2026, 12, 18)),
      ],
      from,
      to,
    );
    expect(items).toEqual([
      expect.objectContaining({
        title: 'Do a1',
        allDay: true,
        layer: 'expiry',
        ref: { kind: 'todo', id: 'a1' },
      }),
    ]);
  });

  test('the layers as data; a layer turned off contributes nothing', () => {
    expect(LAYERS.map((l) => [l.id, l.on])).toEqual([
      ['reminders', true],
      ['wakeUps', true],
      ['routineRuns', true],
      ['expiry', false],
    ]);
    const sources = {
      reminders: [entry({})],
      sessions: [] as HostedSession[],
      todo: [] as TodoItem[],
      routineRuns: [] as RoutineCalendarItem[],
    };
    expect(calendarItems(new Set(['reminders']), sources, from, to, tz)).toHaveLength(1);
    expect(calendarItems(new Set(['wakeUps']), sources, from, to, tz)).toHaveLength(0);
    expect(calendarItems(new Set(['routineRuns']), sources, from, to, tz)).toHaveLength(0);
  });
});

describe('the arrow keys’ focus', () => {
  const at = (ms: number, slot = 18) => ({ day: ms, slot });
  test('across a month’s edge, by day and by week', () => {
    expect(moveFocus(at(L(2026, 12, 31)), 'ArrowRight', 'month', 1)?.day).toBe(L(2027, 1, 1));
    expect(moveFocus(at(L(2027, 2, 28)), 'ArrowDown', 'month', 1)?.day).toBe(L(2027, 3, 7));
    expect(moveFocus(at(L(2027, 3, 3)), 'ArrowUp', 'month', 1)?.day).toBe(L(2027, 2, 24));
    expect(moveFocus(at(L(2026, 12, 1)), 'ArrowLeft', 'month', 1)?.day).toBe(L(2026, 11, 30));
  });

  test('across a daylight-saving change, still at midnight', () => {
    expect(moveFocus(at(L(2027, 3, 27)), 'ArrowRight', 'month', 1)?.day).toBe(L(2027, 3, 28));
    expect(moveFocus(at(L(2027, 3, 28)), 'ArrowRight', 'month', 1)?.day).toBe(L(2027, 3, 29));
  });

  test('Home and End: the week’s first and last day; Page keys: a month', () => {
    expect(moveFocus(at(L(2026, 12, 16)), 'Home', 'month', 1)?.day).toBe(L(2026, 12, 14));
    expect(moveFocus(at(L(2026, 12, 16)), 'End', 'month', 0)?.day).toBe(L(2026, 12, 19));
    expect(moveFocus(at(L(2027, 1, 31)), 'PageDown', 'month', 1)?.day).toBe(L(2027, 2, 28));
  });

  test('in the time grids, up and down move by half an hour within the day', () => {
    expect(moveFocus(at(L(2026, 12, 16), 18), 'ArrowDown', 'week', 1)).toEqual(
      at(L(2026, 12, 16), 19),
    );
    expect(moveFocus(at(L(2026, 12, 16), 0), 'ArrowUp', 'day', 1)).toEqual(at(L(2026, 12, 16), 0));
    expect(moveFocus(at(L(2026, 12, 16), 47), 'ArrowDown', 'day', 1)?.slot).toBe(47);
    expect(moveFocus(at(L(2026, 12, 20), 10), 'ArrowRight', 'week', 1)).toEqual(
      at(L(2026, 12, 21), 10),
    );
    expect(moveFocus(at(L(2026, 12, 16)), 'x', 'week', 1)).toBeNull();
  });
});

describe('the period’s title under each date format', () => {
  const dec16 = L(2026, 12, 16);
  const prefs = (dateFormat: 'auto' | 'd MMM yyyy' | 'MMM d, yyyy' | 'yyyy-MM-dd') => ({
    dateFormat,
  });

  test.each([
    ['d MMM yyyy', 'December 2026', '14–20 Dec 2026', 'Wed 16 Dec 2026'],
    ['MMM d, yyyy', 'December 2026', 'Dec 14–20, 2026', 'Wed, Dec 16, 2026'],
    ['yyyy-MM-dd', '2026-12', '2026-12-14 – 2026-12-20', 'Wed 2026-12-16'],
  ] as const)('%s', (format, month, week, day) => {
    expect(periodTitle('month', dec16, prefs(format), 1, false)).toBe(month);
    expect(periodTitle('week', dec16, prefs(format), 1, false)).toBe(week);
    expect(periodTitle('day', dec16, prefs(format), 1, false)).toBe(day);
  });

  test('a week across months and across years', () => {
    expect(periodTitle('week', L(2026, 12, 2), prefs('d MMM yyyy'), 1, false)).toBe(
      '30 Nov – 6 Dec 2026',
    );
    expect(periodTitle('week', L(2026, 12, 2), prefs('MMM d, yyyy'), 1, false)).toBe(
      'Nov 30 – Dec 6, 2026',
    );
    expect(periodTitle('week', L(2026, 12, 30), prefs('d MMM yyyy'), 1, false)).toBe(
      '28 Dec 2026 – 3 Jan 2027',
    );
    expect(periodTitle('week', L(2026, 12, 30), prefs('MMM d, yyyy'), 1, false)).toBe(
      'Dec 28, 2026 – Jan 3, 2027',
    );
  });

  test('automatic: the language’s own words; three days on a phone', () => {
    expect(periodTitle('month', dec16, prefs('auto'), 1, false, 'en-US')).toBe('December 2026');
    expect(periodTitle('month', dec16, prefs('auto'), 1, false)).toBe('December 2026');
    expect(periodTitle('week', dec16, prefs('auto'), 1, false, 'en-US')).toMatch(
      /Dec.*14.*20.*2026/,
    );
    expect(periodTitle('week', dec16, prefs('d MMM yyyy'), 1, true)).toBe('16–18 Dec 2026');
  });
});
