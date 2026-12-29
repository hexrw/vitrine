// Putting a To do item off (docs/scheduling.md, "Later: a To do item put off"): the choices of when it comes
// back, whether an item can be put off at all, and what the toasts say. Plain data, no DOM.
import { LATER_CHOICES, type LaterChoice, snoozeUntil } from '@shared/repeat';
import { CLOSED_TOAST, LATER } from './glossary-todo';
import type { MenuEntry } from './row-menu';
import type { TodoAction, TodoMenuItem } from './todo-menu';

/** The choice that asks for a date and a time; the others are LATER_CHOICES. */
export const LATER_PICK = 'pick';

/**
 * The choices offered now: this evening only while it is ahead, Monday not on a Sunday, when it is
 * tomorrow. `pick`: with a time of the owner's own, where the page can ask for one.
 */
export function laterChoices(now: number, pick: boolean): MenuEntry<TodoAction>[] {
  const morning = snoozeUntil('morning', now);
  return [
    ...LATER_CHOICES.filter((choice) => {
      const until = snoozeUntil(choice, now);
      return until !== null && !(choice === 'monday' && until === morning);
    }).map(
      (choice): MenuEntry<TodoAction> => ({
        id: 'later',
        label: LATER.choices[choice],
        name: LATER.name,
        group: 'state',
        arg: choice,
      }),
    ),
    ...(pick
      ? [
          {
            id: 'later',
            label: LATER.pick,
            name: LATER.name,
            group: 'state',
            arg: LATER_PICK,
          } satisfies MenuEntry<TodoAction>,
        ]
      : []),
  ];
}

/** Until when a menu's choice puts an item off; null for none of them (a time still to be asked). */
export function laterUntil(arg: string | undefined, now: number): number | null {
  const choice = LATER_CHOICES.find((c): c is LaterChoice => c === arg);
  return choice ? snoozeUntil(choice, now) : null;
}

/** An open item can wait, unless a call of its session waits for its answer right now. */
export function canPutOff(item: Pick<TodoMenuItem, 'record'>, now: number): boolean {
  const r = item.record;
  return r.state === 'open' && !(r.kind === 'question' && (r.waitingUntil ?? 0) > now);
}

/** What the toast says once items were put off: `put` of those asked for, back at `when`. */
export function laterToast(
  items: readonly Pick<TodoMenuItem, 'record'>[],
  put: readonly string[],
  when: string,
): { words: string; note: string | undefined } {
  const one = items.length === 1 ? items[0] : undefined;
  const stay = items.length - put.length;
  return {
    words: LATER.put(one ? one.record.text : CLOSED_TOAST.items(put.length), when),
    note: stay > 0 ? LATER.stays(stay) : undefined,
  };
}

/**
 * How Undo puts items back where they were: those that were away before go away again until their
 * own time, the others come back.
 */
export function undoLater(
  items: readonly TodoMenuItem[],
  moved: readonly string[],
): { back: string[]; later: { until: number; ids: string[] }[] } {
  const back: string[] = [];
  const later = new Map<number, string[]>();
  for (const { record, laterUntil: until } of items) {
    if (!moved.includes(record.id)) continue;
    if (until == null) back.push(record.id);
    else later.set(until, [...(later.get(until) ?? []), record.id]);
  }
  return { back, later: [...later].map(([until, ids]) => ({ until, ids })) };
}
