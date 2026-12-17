import { describe, expect, test } from 'bun:test';
import type { ReminderEntry } from '@shared/types';
import {
  choiceOf,
  clockField,
  fromFields,
  groupAgenda,
  nextWeekStart,
  reminderActions,
  repeatOf,
  toFields,
} from './agenda';

// Wed 16 Dec 2026 12:00, local.
const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const at = (d: number, h = 9) => new Date(2026, 11, d, h, 0).getTime();

function entry(over: Partial<ReminderEntry>): ReminderEntry {
  return {
    id: `m-1:${over.at ?? 0}`,
    reminderId: 'm-1',
    kind: 'reminder',
    title: 'Review',
    notes: null,
    at: NOW,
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

describe('the agenda’s groups', () => {
  test('overdue first, then today, tomorrow, this week, later; each soonest first', () => {
    const items = [
      entry({ title: 'later', at: at(28) }),
      entry({ title: 'week', at: at(19) }),
      entry({ title: 'tomorrow', at: at(17) }),
      entry({ title: 'today late', at: at(16, 18) }),
      entry({ title: 'today', at: at(16, 13) }),
      entry({ title: 'overdue', at: at(15), state: 'due' }),
    ];
    const groups = groupAgenda(items, NOW, 1);
    expect(groups.map((g) => [g.key, g.items.map((i) => i.title)])).toEqual([
      ['overdue', ['overdue']],
      ['today', ['today', 'today late']],
      ['tomorrow', ['tomorrow']],
      ['week', ['week']],
      ['later', ['later']],
    ]);
  });

  test('the week’s first day decides where this week ends; a snoozed one sits at its snooze', () => {
    // Sunday 20 Dec: still this week when weeks start on Monday, next week when on Sunday.
    const sunday = [entry({ title: 'sun', at: at(20) })];
    expect(groupAgenda(sunday, NOW, 1)[0]?.key).toBe('week');
    expect(groupAgenda(sunday, NOW, 0)[0]?.key).toBe('later');
    expect(nextWeekStart(NOW, 1)).toBe(new Date(2026, 11, 21).getTime());
    expect(nextWeekStart(NOW, 0)).toBe(new Date(2026, 11, 20).getTime());
    const snoozed = entry({ at: at(15), state: 'snoozed', snoozedUntil: at(17) });
    expect(groupAgenda([snoozed], NOW, 1)[0]?.key).toBe('tomorrow');
  });

  test('a started event of today stays under today', () => {
    const ev = entry({ kind: 'event', at: at(16, 8), state: 'started' });
    expect(groupAgenda([ev], NOW, 1)[0]?.key).toBe('today');
  });
});

describe('a row’s actions and the form', () => {
  test('a reminder: Done, Snooze, Edit, Cancel; Open when it links; an event: no Done or Snooze', () => {
    expect(reminderActions(entry({}))).toEqual(['done', 'snooze', 'edit', 'cancel']);
    const linked = entry({
      links: { sessionId: 's', hostedId: 'h', sessionTitle: 'x', projectId: null, url: null },
    });
    expect(reminderActions(linked)).toEqual(['done', 'snooze', 'open', 'edit', 'cancel']);
    expect(reminderActions(entry({ kind: 'event' }))).toEqual(['edit', 'cancel']);
  });

  test('repeat choices and back; the fields of a time and back', () => {
    expect(repeatOf('weekdays')).toEqual({ unit: 'week', n: 1, days: [1, 2, 3, 4, 5] });
    expect(choiceOf(repeatOf('weekdays'))).toBe('weekdays');
    expect(choiceOf({ unit: 'month', n: 1 })).toBe('month');
    expect(choiceOf(null)).toBe('none');
    expect(toFields(at(17, 9))).toEqual({ date: '2026-12-17', time: '09:00' });
    expect(fromFields('2026-12-17', '09:00')).toBe(at(17, 9));
    expect(fromFields('17/12/2026', '09:00')).toBeNull();
  });
});

describe('the time field', () => {
  test.each([
    ['14:00', '14:00'],
    ['9', '09:00'],
    ['9:30', '09:30'],
    ['2pm', '14:00'],
    ['2:30 PM', '14:30'],
    ['12am', '00:00'],
  ])('%s reads as %s', (text, field) => {
    expect(clockField(text)).toBe(field);
  });
  test.each(['', '25:00', '9:75', '13pm', 'noon'])('refuses %p', (text) => {
    expect(clockField(text)).toBeNull();
  });
});
