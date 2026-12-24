import { describe, expect, test } from 'bun:test';
import type { ReminderEntry } from '@shared/types';
import { reminderActions } from './agenda';
import { reminderButtons, reminderMenu, SNOOZE_PICK } from './reminder-menu';

const NOW = new Date(2026, 11, 16, 12, 0).getTime();

const entry = (over: Partial<ReminderEntry> = {}): ReminderEntry =>
  ({
    id: 'm-1:0',
    reminderId: 'm-1',
    kind: 'reminder',
    title: 'Review',
    at: NOW,
    state: 'upcoming',
    repeat: null,
    links: { sessionId: null, hostedId: null, sessionTitle: null, projectId: null, url: null },
    ...over,
  }) as ReminderEntry;

describe('a reminder’s row', () => {
  test('its buttons: Snooze, and Done once it is due; an event has neither', () => {
    expect(reminderButtons(entry())).toEqual(['snooze']);
    expect(reminderButtons(entry({ state: 'snoozed' }))).toEqual(['snooze']);
    expect(reminderButtons(entry({ state: 'due' }))).toEqual(['done', 'snooze']);
    expect(reminderButtons(entry({ kind: 'event' }))).toEqual([]);
  });

  test('its menu holds every action the row has, whatever its state', () => {
    const linked = {
      links: { sessionId: 's', hostedId: 'h', sessionTitle: 'x', projectId: null, url: null },
    };
    for (const e of [
      entry(),
      entry({ state: 'due' }),
      entry(linked),
      entry({ kind: 'event', ...linked }),
    ]) {
      expect(reminderMenu(e, NOW).map((m) => m.id)).toEqual(reminderActions(e));
    }
  });

  test('Snooze opens its choices, the picked time last; Cancel says what it cancels', () => {
    const menu = reminderMenu(entry({ repeat: { unit: 'day', n: 1 } }), NOW);
    const args = menu.find((m) => m.id === 'snooze')?.sub?.map((s) => s.arg) ?? [];
    expect(args[0]).toBe('10m');
    expect(args.at(-1)).toBe(SNOOZE_PICK);
    expect(menu.find((m) => m.id === 'cancel')).toMatchObject({
      label: 'Cancel the reminder and its repeats',
      group: 'danger',
    });
  });
});
