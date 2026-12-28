// The menu of a To do line, for whichever line it opened on (a right-click, the menu key,
// Shift+F10, a long press, its "more" button or the `.` key): the entries its kind has, the same
// its buttons and keys run.
import type { TodoView } from '@shared/types';
import { MenuEntries, RowMenu, type RowMenuControl } from '@/components/row-menu';
import { viewer } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import type { ReminderAction } from '@/lib/agenda';
import { ROW_MENU } from '@/lib/glossary-menus';
import { menuIn } from '@/lib/modes';
import { reminderMenu } from '@/lib/reminder-menu';
import { lineText, type TodoLine } from '@/lib/todo-lines';
import { type TodoAction, todoMenu } from '@/lib/todo-menu';
import { REMINDER_ICONS, type ReminderActs } from '../reminders/reminder-rows';
import { TODO_ICONS } from './todo-parts';

/** Whether a line has a menu: an item and a reminder do, the others have their one way on. */
export const hasMenu = (line: TodoLine): boolean =>
  line.kind === 'item' || line.kind === 'reminder';

export function TodoLineMenu({
  menu,
  view,
  selected,
  history,
  busy,
  onItem,
  reminders,
}: {
  menu: RowMenuControl<TodoLine>;
  view: TodoView;
  selected: ReadonlySet<string>;
  /** The line whose history shows. */
  history: string | null;
  busy: string | null;
  onItem: (line: TodoLine & { kind: 'item' }, id: TodoAction, arg?: string) => void;
  reminders: ReminderActs;
}) {
  const modes = useMode();
  return (
    <RowMenu menu={menu} label={(line) => ROW_MENU.menuFor(lineText(line))}>
      {(line) => {
        if (line.kind === 'item') {
          return (
            <MenuEntries<TodoAction>
              entries={menuIn(
                todoMenu(line.item, {
                  view,
                  selected: selected.has(line.key),
                  history: history === line.key,
                  busy: busy === line.key,
                  pick: true,
                  viewer: viewer(),
                }),
                'todo',
                modes.ctx,
              )}
              run={(id, arg) => onItem(line, id, arg)}
              icons={TODO_ICONS}
            />
          );
        }
        if (line.kind === 'reminder') {
          return (
            <MenuEntries<ReminderAction>
              entries={menuIn(reminderMenu(line.entry, Date.now()), 'reminder', modes.ctx)}
              run={(id, arg) => reminders.choose(line.entry, id, arg)}
              icons={REMINDER_ICONS}
            />
          );
        }
        return null;
      }}
    </RowMenu>
  );
}
