// To do by keys (lib/keymap.ts, `todo`): j and k move the current line, the letters press the
// button of its detail that carries the key, so no key does what no button shows. With items
// selected they act on all of those. None acts while a field has the focus, and none answers a
// permission or a plan.
import { useEffect, useRef } from 'react';
import { dialogOpen, useShortcuts } from '@/features/shortcuts/registry';
import { escapes } from '@/lib/composing';
import { allowShortcut } from '@/lib/keys';
import { undoLast } from './undo';

/** The detail that shows. */
export const detailShown = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-todo-detail]');

/** Presses the detail's button of that act; false where it has none. */
export function pressAct(act: string): boolean {
  const button = detailShown()?.querySelector<HTMLElement>(`[data-act="${act}"]`);
  if (!button) return false;
  button.click();
  return true;
}

/** Opens a button's menu as the arrow on it does, its first entry in focus; false without one. */
export function openMenuOf(selector: string): boolean {
  const button = document.querySelector<HTMLElement>(selector);
  if (!button || button.matches(':disabled')) return false;
  button.focus();
  return !button.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
  );
}

/**
 * Later: its times, over the selected lines or under the detail's button; on a phone, where the
 * button is in the menu, that menu.
 */
function openLater(menu: () => unknown): unknown {
  if (openMenuOf('[data-act="later-many"]')) return true;
  const button = detailShown()?.querySelector<HTMLElement>('[data-act="later"]');
  return button && !button.checkVisibility() ? menu() : openMenuOf('[data-act="later"]');
}

/** Where a question is answered: its field, else its first option. Never a permission's buttons. */
const ANSWERS = [
  '[data-answer-box] textarea',
  '[data-answer-box] [data-option]',
  '[data-request-card="question"] textarea',
  '[data-request-card="question"] [data-slot="toggle-group-item"]',
];
/** The options of the question shown, as 1 to 9 count them. */
const OPTIONS =
  '[data-answer-box] [data-option], [data-request-card="question"] [data-slot="toggle-group-item"]';

/** Enter on a line: into the answer, else the link or page it leads to, else its detail. */
function openMain(): boolean {
  const detail = detailShown();
  if (!detail) return false;
  for (const at of ANSWERS) {
    const field = detail.querySelector<HTMLElement>(at);
    if (!field) continue;
    field.focus();
    return true;
  }
  if (pressAct('open')) return true;
  // A routine or a held wake-up: onto its first button, which another press then does. A draft: onto
  // its Copy. Else the detail itself, so Tab goes on into it (a permission's card).
  const at = detail.querySelector<HTMLElement>(
    '[data-act="main"]:not(:disabled), [data-slot="draft"] button',
  );
  (at ?? detail).focus();
  return true;
}

function choose(digit: number): boolean {
  const options = detailShown()?.querySelectorAll<HTMLElement>(OPTIONS);
  const option = options?.[digit - 1];
  if (!option) return false;
  option.click();
  return true;
}

/** Its session: the detail's button, else its first link there (a dialog read from the screen). */
function openSession(): boolean {
  if (pressAct('session')) return true;
  const link = detailShown()?.querySelector<HTMLElement>('a[href^="/sessions/"], a[href^="/s/"]');
  link?.click();
  return link != null;
}

/** The focus is on a control of its own: Enter is that control's. */
const onControl = (): boolean =>
  document.activeElement?.matches('button, a[href], [role="menuitem"], summary') === true &&
  !document.activeElement.matches('[data-todo-open]');

export interface TodoKeys {
  step: (by: 1 | -1) => void;
  /** Marks done or drops the selected items; false when none is selected. */
  many: (state: 'done' | 'dropped') => boolean;
  /** Lists the defaults of the selected questions; false when none is selected. */
  defaults: () => boolean;
  select: () => unknown;
  view: () => void;
  find: () => void;
  filters: () => boolean;
  menu: () => unknown;
  /** Escape: from the detail back to the line, else what is found, else the selection. */
  leave: () => boolean;
}

export function useTodoKeys(keys: TodoKeys): void {
  useShortcuts('todo', {
    'todo.next': () => keys.step(1),
    'todo.prev': () => keys.step(-1),
    'todo.open': () => (onControl() ? false : openMain()),
    'todo.close': () => keys.many('done') || pressAct('close'),
    'todo.drop': () => keys.many('dropped') || pressAct('drop'),
    'todo.later': () => openLater(keys.menu),
    'todo.default': () => keys.defaults() || pressAct('default'),
    'todo.copy': () => {
      const copy = detailShown()?.querySelector<HTMLElement>('[data-slot="draft"] button');
      if (!copy) return false;
      copy.click();
    },
    'todo.session': openSession,
    'todo.select': keys.select,
    'todo.undo': undoLast,
    'todo.view': keys.view,
    'todo.find': keys.find,
    'todo.filters': keys.filters,
    'todo.menu': keys.menu,
  });
  // The digits and Escape: a range, and a key that answers from a field too.
  const leave = useRef(keys.leave);
  useEffect(() => {
    leave.current = keys.leave;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || dialogOpen()) return;
      if (escapes(event)) {
        if (leave.current()) event.preventDefault();
        return;
      }
      const at = document.activeElement;
      const target =
        at instanceof HTMLElement
          ? {
              tagName: at.tagName,
              isContentEditable: at.isContentEditable,
              type: at instanceof HTMLInputElement ? at.type : null,
            }
          : null;
      if (!/^[1-9]$/.test(event.key) || !allowShortcut(event, target, false)) return;
      if (choose(Number(event.key))) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
