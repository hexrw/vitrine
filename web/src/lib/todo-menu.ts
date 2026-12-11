// What To do offers for an item, as plain data: its row's context menu and its "more" button hold
// every one of the row's buttons and links, by the same names.
import type { TodoItem, TodoView } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { TERMINAL } from './glossary-terminal';
import {
  COPY_DRAFT,
  DESELECT,
  DROP,
  HISTORY,
  MARK_ANSWERED,
  MARK_DONE,
  REOPEN,
  SELECT,
} from './glossary-todo';
import type { MenuEntry } from './row-menu';

export type TodoAction =
  | 'session'
  | 'terminal'
  | 'close'
  | 'drop'
  | 'reopen'
  | 'select'
  | 'history'
  | 'copyText'
  | 'copyDraft';

export interface TodoMenuContext {
  view: TodoView;
  selected: boolean;
  /** Its history shows. */
  history: boolean;
  /** A change to it is on its way. */
  busy: boolean;
}

export function todoMenu(item: TodoItem, ctx: TodoMenuContext): MenuEntry<TodoAction>[] {
  const r = item.record;
  const saving = ctx.busy ? ROW_MENU.saving : null;
  const open = ctx.view === 'open';
  const entries: (MenuEntry<TodoAction> | null)[] = [
    { id: 'session', label: TERMINAL.openSessionPage, group: 'open' },
    item.session.hostedId
      ? { id: 'terminal', label: TERMINAL.openInSessions, group: 'open' }
      : null,
    open
      ? {
          id: 'close',
          label: r.kind === 'question' ? MARK_ANSWERED : MARK_DONE,
          group: 'state',
          disabled: saving,
        }
      : null,
    open ? { id: 'drop', label: DROP, group: 'state', disabled: saving } : null,
    open ? null : { id: 'reopen', label: REOPEN, group: 'state', disabled: saving },
    open
      ? { id: 'select', label: ctx.selected ? DESELECT : SELECT, name: SELECT, group: 'organise' }
      : null,
    { id: 'history', label: HISTORY, group: 'organise', checked: ctx.history },
    { id: 'copyText', label: ROW_MENU.copyText, group: 'copy' },
    r.kind === 'action' && r.draft ? { id: 'copyDraft', label: COPY_DRAFT, group: 'copy' } : null,
  ];
  return entries.filter((e): e is MenuEntry<TodoAction> => e !== null);
}
