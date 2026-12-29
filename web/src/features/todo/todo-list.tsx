// To do's list: one line per thing that waits, in sections, the current one marked (lib/todo-lines.ts
// says what each line holds). In a narrow pane at a desk the current line's detail is drawn under
// it. A line's own controls stand over its right edge on hover, always on a touch screen.
import type { TodoView } from '@shared/types';
import { Check, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { LINE_GRID, LIST_GROUP, LIST_HEADING, LIST_PAD, Line } from '@/components/line';
import { oneTabStop } from '@/components/one-tab-stop';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { SkipTarget } from '@/components/skip-links';
import { StateShape } from '@/components/state-shape';
import { Checkbox } from '@/components/ui/checkbox';
import { formatDateTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { TODO_PAGE } from '@/lib/glossary';
import { TODO_PAGE_WORDS } from '@/lib/glossary-todo';
import { shortAgo } from '@/lib/terminal-list';
import { lineLook, type TodoLine, type TodoSection } from '@/lib/todo-lines';
import { type TodoAction, todoMain } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { hasMenu } from './todo-menu-box';
import { Source } from './todo-parts';

/** What the lines ask of the page. */
export interface ListActs {
  /** A press: the line is current, and on a phone its detail opens. */
  pick: (key: string) => void;
  /** The focus is on it: it is current. */
  look: (key: string) => void;
  select: (key: string, on: boolean) => void;
  item: (line: TodoLine & { kind: 'item' }, id: TodoAction) => void;
}

export interface ListLook {
  view: TodoView;
  now: number;
  current: string | null;
  selected: ReadonlySet<string>;
  busy: string | null;
  menu: RowMenuControl<TodoLine>;
  acts: ListActs;
  /** The current line's detail, drawn under it; null where it stands beside the list. */
  under: ReactNode;
}

/** The lines are one Tab stop: ↑ ↓ move between them, Tab walks the one in focus, then out. */
const LIST_KEYS = oneTabStop({
  // A session's heading, a link to it, is on the arrows' way; Tab enters the list at a line.
  items: '[data-todo-line], [data-todo-session]',
  current: ['[data-todo-line]:has([aria-current="true"])', '[data-todo-line]'],
  keepTab: '[data-todo-line], [data-todo-session]',
});

/** What tells a line's element apart, by its kind. */
function marks(line: TodoLine): Record<string, string | undefined> {
  switch (line.kind) {
    case 'item':
      return { 'data-todo': line.item.record.id };
    case 'dialog':
      return { 'data-native-dialog': line.ask.session.id };
    case 'screen':
      return { 'data-screen-ask': line.hosted.id };
    case 'system':
      return { 'data-system-line': line.ask.id };
    case 'automation':
      return { 'data-automation': line.entry.key };
    case 'reminder':
      return {
        'data-reminder': line.entry.reminderId,
        'data-reminder-state': line.entry.state,
      };
    case 'check':
      return { 'data-check-session': line.card.id };
    case 'improvement':
      return { 'data-todo-improvements': line.entry.runId };
    case 'answers':
      return { 'data-todo-answers': line.items[0]?.session.id };
  }
}

function LineRow({ line, named, look }: { line: TodoLine; named: boolean; look: ListLook }) {
  const { view, now, acts, menu } = look;
  const { text, second, tone, shape, at, until } = lineLook(line, now, named);
  const current = look.current === line.key;
  const item = line.kind === 'item' ? line : null;
  const choice = item !== null && view === 'open';
  const chosen = choice && look.selected.has(line.key);
  // Once one is selected every line shows its box; before that the line under the pointer does.
  const choosing = choice && look.selected.size > 0;
  // On a phone a swipe to the left does its main action.
  const main = choice && item ? todoMain(item.item, now) : null;
  const swipe = useRowSwipe(
    main && {
      label: main.label,
      icon: main.id === 'drop' ? X : Check,
      acts: main.undone,
      busy: look.busy === line.key,
      run: () => item && acts.item(item, main.id),
    },
    menu.triggers(line),
  );
  // A line without a menu keeps the browser's own.
  const more = hasMenu(line);
  return (
    <li data-todo-line={line.key} {...marks(line)} aria-label={text} {...(more ? swipe.row : {})}>
      {more && swipe.strip}
      <div
        className={cn(
          'group/row relative rounded-sm',
          // A phone shows no detail beside the list, so none of its lines is the open one.
          current ? 'bg-fill-strong phone:bg-transparent' : 'hover:bg-fill',
        )}
      >
        <button
          type="button"
          data-todo-open={line.key}
          data-row-focus=""
          aria-current={current || undefined}
          onClick={() => acts.pick(line.key)}
          onFocus={() => acts.look(line.key)}
          className={cn(
            LINE_GRID,
            'min-h-(--row-two-h) w-full rounded-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
            // Beside a line's menu, and as far from the edge without one: the times share an edge.
            'pointer-coarse:pr-12',
          )}
        >
          <Line
            mark={
              <span
                className={cn(
                  'grid',
                  choice && 'pointer-fine:group-hover/row:invisible',
                  choosing && 'invisible',
                )}
              >
                <StateShape shape={shape} />
              </span>
            }
            tone={tone}
            second={second}
            facts={
              at !== null && (
                <time
                  dateTime={new Date(until ?? at).toISOString()}
                  title={formatDateTime(until ?? at, { weekday: true })}
                  className={cn(
                    more &&
                      'pointer-fine:group-focus-within/row:invisible pointer-fine:group-hover/row:invisible',
                  )}
                >
                  {until === undefined ? shortAgo(at, now) : whenLabel(until, now)}
                </time>
              )
            }
          >
            <span title={text}>{text}</span>
          </Line>
        </button>
        {choice && (
          <span
            className={cn(
              'absolute top-0 left-1 grid h-(--row-two-h) w-(--gutter-w) place-items-center',
              !choosing &&
                'opacity-0 focus-within:opacity-100 pointer-coarse:hidden pointer-fine:group-hover/row:opacity-100',
            )}
          >
            <Checkbox
              checked={chosen}
              onCheckedChange={(on) => acts.select(line.key, on === true)}
              aria-label={TODO_PAGE_WORDS.selectOne(text)}
              className="bg-background"
            />
          </span>
        )}
        {more && (
          <MoreButton
            name={text}
            expanded={menu.isOpenFor(line)}
            onOpen={(button) => menu.openAt(line, button, 'button')}
            className="absolute top-0.5 right-1 size-6 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:-translate-y-1/2 pointer-coarse:opacity-100"
          />
        )}
      </div>
      {current && look.under}
    </li>
  );
}

export function TodoList({
  sections,
  look,
  children,
}: {
  sections: readonly TodoSection[];
  look: ListLook;
  /** Under the last section. */
  children?: ReactNode;
}) {
  return (
    <div data-page-list='[data-todo-open][aria-current="true"]' className={LIST_PAD} {...LIST_KEYS}>
      <SkipTarget />
      {sections.map((section) => (
        <section
          key={section.key}
          aria-label={section.label ?? TODO_PAGE}
          data-todo-section={section.key}
          className={LIST_GROUP}
        >
          {section.label !== null && (
            <h2 data-todo-session={section.session?.id} className={LIST_HEADING}>
              <span className="min-w-0 truncate">
                {section.session ? <Source session={section.session} inMenu /> : section.label}
              </span>
              <span className="fact shrink-0">{section.lines.length}</span>
              {section.reason && (
                <span data-todo-reason="" className="fact ml-auto shrink-0 pl-2">
                  {section.reason}
                </span>
              )}
            </h2>
          )}
          <ul className="overflow-hidden">
            {section.lines.map((line) => (
              <LineRow
                key={line.key}
                line={line}
                // Its session is said once: by the heading over it, else on the line.
                named={section.session === undefined}
                look={look}
              />
            ))}
          </ul>
        </section>
      ))}
      {children}
    </div>
  );
}
