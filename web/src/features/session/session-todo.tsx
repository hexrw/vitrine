// What a session asks of the owner, read from To do's own list so its page and To do show the same
// items with the same controls: its open action items and questions, the dialog of Claude Code's
// it waits on, the reminders tied to it that came due. One runner for its rows' buttons, their
// menus and the palette (features/todo/todo-run.ts).
import { waitsOnOwner } from '@shared/late-answer';
import type { ReminderEntry, TodoDialog, TodoItem } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { answersQuery } from '@/api/answers';
import { todoQuery } from '@/api/queries';
import { useNow } from '@/hooks/use-now';
import { REMINDERS } from '@/lib/glossary-reminders';
import { ANSWER } from '@/lib/glossary-story';
import { LATE } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';
import { ReminderList } from '../reminders/reminder-rows';
import { TodoRow } from '../todo/todo-row';
import { focusNextTodo, type TodoRunner, useTodoChange, useTodoRun } from '../todo/todo-run';

export interface SessionTodo {
  sessionId: string;
  /** Its open action items and questions, as To do lists them. */
  items: readonly TodoItem[];
  /** The dialog of Claude Code's it waits on now; null when none. */
  dialog: TodoDialog | null;
  /** Reminders tied to it that came due and are not done. */
  reminders: readonly ReminderEntry[];
  /** To do's list has arrived. */
  loaded: boolean;
  /** The hosted session that runs it; null when Vitrine does not; undefined until known. */
  hostedId: string | null | undefined;
  run: TodoRunner;
  /** The item a change is on its way for. */
  busy: string | null;
}

const EMPTY: readonly never[] = [];

export function useSessionTodo(sessionId: string): SessionTodo {
  const todo = useQuery({
    ...todoQuery('open'),
    select: (data) => ({
      items: data.items.filter((i) => i.session.id === sessionId),
      dialog: data.dialogs?.find((d) => d.session.id === sessionId) ?? null,
      reminders: (data.reminders ?? []).filter((r) => r.links.sessionId === sessionId),
    }),
  });
  const target = useQuery(answersQuery(sessionId)).data?.session;
  const items: readonly TodoItem[] = todo.data?.items ?? EMPTY;
  // A row that left the list hands the focus to the next (the one before when it was last).
  // A row reopened from the Work list leaves the focus where it is.
  const change = useTodoChange((gone) => {
    const ids = items.map((i) => i.record.id);
    if (gone.some((id) => ids.includes(id))) focusNextTodo(ids, gone);
  });
  const run = useTodoRun(change);
  return {
    sessionId,
    items,
    dialog: todo.data?.dialog ?? null,
    reminders: todo.data?.reminders ?? EMPTY,
    loaded: todo.data !== undefined,
    hostedId: target === undefined ? undefined : (target?.hostedId ?? null),
    run,
    busy: change.busy,
  };
}

/** Lines in the waiting card, not a card in it: from its title's edge, a line between two of them. */
const LIST = 'grid divide-y [&+ul]:border-t [&+ul]:pt-2.5';
/** The same line over the first, where Claude Code's own request stands above it. */
const LINE_OVER = 'border-t pt-2.5';

/**
 * The session's open questions and action items as To do's rows (`place` 'session'): each
 * answered, marked done, dropped, copied or opened right here, its menu and history with it.
 * `quiet`: the questions the session went on without, and nothing else; without it, the rest.
 * `below`: they stand under what Claude Code asks, a line between.
 */
export function SessionTodoRows({
  todo,
  quiet = false,
  below = false,
}: {
  todo: SessionTodo;
  quiet?: boolean;
  below?: boolean;
}) {
  const now = useNow();
  const listed = todo.items.filter((i) => waitsOnOwner(i.record) !== quiet);
  const questions = listed.filter((i) => i.record.kind === 'question');
  const actions = listed.filter((i) => i.record.kind === 'action');
  const over = (first: boolean) => below && first && LINE_OVER;
  const row = (item: TodoItem) => (
    <TodoRow
      key={item.record.id}
      item={item}
      view="open"
      now={now}
      run={todo.run}
      busy={todo.busy === item.record.id}
      place="session"
    />
  );
  return (
    <>
      {questions.length > 0 && (
        <ul
          aria-label={quiet ? LATE.section : ANSWER.openQuestions}
          className={cn(LIST, over(true))}
        >
          {questions.map(row)}
        </ul>
      )}
      {actions.length > 0 && (
        <ul aria-label={ANSWER.openActions} className={cn(LIST, over(questions.length === 0))}>
          {actions.map(row)}
        </ul>
      )}
      {!quiet && todo.reminders.length > 0 && (
        <div className={cn('text-foreground', over(listed.length === 0))}>
          <ReminderList items={todo.reminders} now={now} label={REMINDERS.todoSection} />
        </div>
      )}
    </>
  );
}
