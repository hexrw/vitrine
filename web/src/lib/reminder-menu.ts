// What a reminder's or an event's row offers (the Calendar's agenda, To do's Reminders, a
// session's page), as plain data: the same entries in its context menu and its "more" button, and
// which of them stand as buttons on the row.
import { SNOOZE_CHOICES, snoozeUntil } from '@shared/repeat';
import type { ReminderEntry } from '@shared/types';
import { type ReminderAction, reminderActions } from './agenda';
import { REMINDERS } from './glossary-reminders';
import type { MenuEntry } from './row-menu';

/** The Snooze entry that asks for a date and a time; the others are SNOOZE_CHOICES. */
export const SNOOZE_PICK = 'pick';

/** The row's buttons: Snooze, and Done before it once the reminder is due. The menu holds all. */
export const reminderButtons = (e: ReminderEntry): ReminderAction[] =>
  reminderActions(e).filter((a) => a === 'snooze' || (a === 'done' && e.state === 'due'));

const snoozeEntries = (now: number): MenuEntry<ReminderAction>[] => [
  ...SNOOZE_CHOICES.filter((choice) => snoozeUntil(choice, now) !== null).map(
    (choice): MenuEntry<ReminderAction> => ({
      id: 'snooze',
      label: REMINDERS.snooze[choice],
      name: REMINDERS.actions.snooze,
      group: 'state',
      arg: choice,
    }),
  ),
  {
    id: 'snooze',
    label: REMINDERS.snooze.pick,
    name: REMINDERS.actions.snooze,
    group: 'state',
    arg: SNOOZE_PICK,
  },
];

function entryOf(id: ReminderAction, e: ReminderEntry, now: number): MenuEntry<ReminderAction> {
  const label = REMINDERS.actions[id];
  switch (id) {
    case 'open':
      return { id, label, group: 'open' };
    case 'done':
      return { id, label, group: 'state', keys: ['d'] };
    case 'snooze':
      return { id, label, group: 'state', keys: ['s'], sub: snoozeEntries(now) };
    case 'edit':
      return { id, label, group: 'organise', keys: ['e'] };
    case 'cancel':
      return {
        id,
        label: REMINDERS.cancelWhat(e),
        name: label,
        group: 'danger',
        keys: ['Delete'],
      };
  }
}

export function reminderMenu(e: ReminderEntry, now: number): MenuEntry<ReminderAction>[] {
  return reminderActions(e).map((id) => entryOf(id, e, now));
}
