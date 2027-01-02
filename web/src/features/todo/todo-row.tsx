// One action item or question as a row with its controls, on its own session's page (the answer
// block of its Overview) and on the Sessions page's home pane. To do itself shows a line and its
// detail (todo-list.tsx, todo-detail.tsx) from the same parts and the same functions.
import type { TodoItem, TodoView } from '@shared/types';
import { Check, RotateCcw, X } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { viewer } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { ago } from '@/lib/format';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  ACTION_KIND,
  DROP,
  MARK_ANSWERED,
  MARK_DONE,
  QUESTION,
  REOPEN,
  SESSION_ENDED,
} from '@/lib/glossary-todo';
import { menuIn } from '@/lib/modes';
import { sessionEnded, settledText, todoSessionTitle } from '@/lib/todo';
import { type TodoAction, todoMenu } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { Source, TODO_ICONS, TodoBody, Where } from './todo-parts';
import type { TodoRunner } from './todo-run';

export { Source, TODO_ICONS, todoSessionTitle as sessionLabel };

/**
 * One action item or question with its controls: Mark done (Mark answered) and Drop, or Reopen,
 * its answer box while it is an open question, its history, and its menu (a right-click, the menu
 * key, Shift+F10, a long press or its "more" button).
 */
export function TodoRow({
  item,
  view,
  now,
  run,
  busy,
  place,
  line,
  open = true,
}: {
  item: TodoItem;
  view: TodoView;
  now: number;
  /** Runs its actions (useTodoRun): its buttons, its menu and the palette call the same. */
  run: TodoRunner;
  busy: boolean;
  /** Its own session's page, or the Sessions page's home pane. */
  place: 'session' | 'home';
  /** Its card (the home pane's), given its menu's button; the rest shows under it while `open`. */
  line?: (more: ReactNode) => ReactNode;
  open?: boolean;
}) {
  const modes = useMode();
  const [history, setHistory] = useState(false);
  const r = item.record;
  // Its menu: a right-click, the menu key, Shift+F10, a long press or its "more" button.
  const menu = useRowMenu<TodoItem>((a, b) => a.record.id === b.record.id);
  const act = (id: TodoAction, arg?: string) => {
    if (id === 'history') setHistory((on) => !on);
    else run(item, id, arg);
  };
  const titleId = useId();
  const settled = settledText(r);
  // An open item of a session that has ended: marked, with Drop first.
  const ended = view === 'open' && r.state === 'open' && sessionEnded(item.session);
  // A question's filled button is its answer's, as in To do's detail.
  const asks = r.kind === 'question';
  const closeButton = (
    <Button
      key="close"
      size="sm"
      variant={asks ? 'outline' : ended ? 'ghost' : 'secondary'}
      disabled={busy}
      onClick={() => act('close')}
    >
      <Check aria-hidden="true" />
      {asks ? MARK_ANSWERED : MARK_DONE}
    </Button>
  );
  const dropButton = (
    <Button
      key="drop"
      size="sm"
      variant={asks ? 'outline' : ended ? 'secondary' : 'ghost'}
      disabled={busy}
      onClick={() => act('drop')}
    >
      <X aria-hidden="true" />
      {DROP}
    </Button>
  );
  const more = (
    <MoreButton
      name={r.text}
      expanded={menu.isOpenFor(item)}
      onOpen={(button) => menu.openAt(item, button, 'button')}
      className="pointer-coarse:size-11"
    />
  );
  return (
    <>
      <li
        data-todo={r.id}
        aria-labelledby={open ? titleId : undefined}
        aria-label={open ? undefined : r.text}
        // The home pane's card has its own look and its time: `group/row` would hide that on hover.
        className={cn(!line && 'group/row py-2.5 first:pt-0 last:pb-0')}
        {...menu.triggers(item)}
      >
        {line?.(more)}
        {/* One column that may shrink below its words' widest line, so large text wraps. */}
        <div
          hidden={!open}
          className={cn(
            'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2',
            line && 'pt-2 pb-1.5 pl-(--list-indent)',
          )}
        >
          {/* On the home pane its session comes first: the card's first stop, Enter opens it. */}
          {place === 'home' && !line && (
            <p className="flex min-w-0 text-sm">
              <Source session={item.session} />
            </p>
          )}
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="grid min-w-0 flex-[1_1_18rem] gap-0.5">
              <p className="order-last flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
                <span>{r.kind === 'action' ? ACTION_KIND[r.actionKind] : QUESTION}</span>
                {r.kind === 'action' && r.to && <span>to {r.to}</span>}
                {settled && r.closedAt !== null && (
                  <span className="font-medium text-foreground">
                    {settled.label} {ago(r.closedAt, now)}
                  </span>
                )}
                {ended && <span>{SESSION_ENDED}</span>}
                {r.kind === 'action' && r.where && <Where where={r.where} />}
              </p>
              <h3
                id={titleId}
                // Under a line that says it, it is there for a screen reader alone.
                className={cn('break-words type-card-title', line && 'sr-only')}
              >
                {r.text}
              </h3>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:ml-auto">
              {view === 'open' ? (
                ended ? (
                  [dropButton, closeButton]
                ) : (
                  [closeButton, dropButton]
                )
              ) : (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => act('reopen')}>
                  <RotateCcw aria-hidden="true" />
                  {REOPEN}
                </Button>
              )}
              {!line && more}
            </div>
          </div>
          <TodoBody
            item={item}
            view={view}
            now={now}
            onHome={place === 'home'}
            where={false}
            history={history}
            onHistory={() => setHistory((on) => !on)}
          />
        </div>
      </li>
      {/* Beside the row, not in it: the menu's own clicks and keys are not the row's. */}
      <RowMenu menu={menu} label={() => ROW_MENU.menuFor(r.text)}>
        {() => (
          <MenuEntries<TodoAction>
            entries={menuIn(
              todoMenu(item, { view, selected: false, history, busy, place, viewer: viewer() }),
              'todo',
              modes.ctx,
            )}
            run={act}
            icons={TODO_ICONS}
          />
        )}
      </RowMenu>
    </>
  );
}
