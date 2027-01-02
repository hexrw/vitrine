// To do's list: one row per thing that waits, in groups (components/group-list.tsx), the current one
// marked (lib/todo-lines.ts says what each line holds). At a row's left is the mark of the session
// it comes from, at its right the state's and its time. In a narrow pane at a desk the current
// line's detail is drawn under it. A line's own controls stand over its right edge on hover, always
// on a touch screen but a phone, where the line opens a page that has its menu.
import type { TodoView } from '@shared/types';
import { Bell, Check, Lightbulb, type LucideIcon, Repeat, X } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  GROUP_PAD,
  GROUP_ROWS,
  GROUP_SECTION,
  KindSign,
  LIST_HEADING,
  MORE_ON_PAGE,
  PAST_MORE,
  ROW_MORE,
  ROW_WHOLE,
  rowTint,
} from '@/components/group-list';
import { oneTabStop } from '@/components/one-tab-stop';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { SkipTarget } from '@/components/skip-links';
import { StateShape } from '@/components/state-shape';
import { Checkbox } from '@/components/ui/checkbox';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useMarks } from '@/hooks/use-marks';
import type { Marks } from '@/lib/card-mark';
import { formatDateTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { TODO_PAGE } from '@/lib/glossary';
import { TODO_PAGE_WORDS } from '@/lib/glossary-todo';
import { springs } from '@/lib/spring-open';
import { shortAgo } from '@/lib/terminal-list';
import {
  lineLook,
  lineMark,
  lineSessionId,
  saidByCard,
  type TodoLine,
  type TodoSection,
} from '@/lib/todo-lines';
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
function lineData(line: TodoLine): Record<string, string | undefined> {
  switch (line.kind) {
    case 'item':
      return { 'data-todo': line.item.record.id };
    case 'dialog':
      return { 'data-native-dialog': line.ask.session.id };
    case 'screen':
      return { 'data-screen-ask': line.hosted.id };
    case 'blocker':
      return { 'data-todo-blocker': line.entry.blocker.id };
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

/** What leads a line that no session asks. */
const SIGN: Partial<Record<TodoLine['kind'], LucideIcon>> = {
  automation: Repeat,
  reminder: Bell,
  improvement: Lightbulb,
};

function LineRow({
  line,
  named,
  look,
  marks,
}: {
  line: TodoLine;
  named: boolean;
  look: ListLook;
  marks: Marks;
}) {
  const { view, now, acts, menu } = look;
  const current = look.current === line.key;
  const under = current ? look.under : null;
  const { text, second, tone, shape, at, until } = lineLook(line, now, named, under !== null);
  const mark = lineMark(line, marks);
  const sign = SIGN[line.kind];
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
  const leadsTo = lineSessionId(line);
  return (
    <li
      data-todo-line={line.key}
      {...lineData(line)}
      aria-label={text}
      {...(more ? swipe.row : {})}
    >
      {more && swipe.strip}
      <div
        data-active={current}
        data-chosen={chosen}
        {...(leadsTo ? springs('row', leadsTo) : {})}
        style={rowTint(mark)}
        // Without a menu nothing takes the time's place on hover, so it stays.
        className={cn('tinted-row', more && 'group/row')}
      >
        <button
          type="button"
          data-todo-open={line.key}
          data-row-focus=""
          aria-current={current || undefined}
          onClick={() => acts.pick(line.key)}
          onFocus={() => acts.look(line.key)}
          className={cn(
            cardLink(second !== ''),
            'w-full',
            // Beside a line's menu, and as far from the edge without one: the times share an edge.
            PAST_MORE,
            under !== null && !saidByCard(line) && ROW_WHOLE,
            // The box takes the mark's place, as on a session's card.
            choice && 'pointer-fine:group-hover/row:**:data-session-icon:invisible',
            choosing && '**:data-session-icon:invisible',
          )}
        >
          <CardFace
            mark={mark}
            picked={mark === null && sign && <KindSign icon={sign} />}
            state={<StateShape shape={shape} />}
            tone={tone}
            second={second}
            age={
              at !== null && (
                <time
                  dateTime={new Date(until ?? at).toISOString()}
                  title={formatDateTime(until ?? at, { weekday: true })}
                >
                  {until === undefined ? shortAgo(at, now) : whenLabel(until, now)}
                </time>
              )
            }
          >
            <span title={text}>{text}</span>
          </CardFace>
        </button>
        {choice && (
          <span
            className={cn(
              'absolute inset-y-0 left-(--session-pad) grid w-(--session-icon) place-items-center',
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
            className={cn(ROW_MORE, MORE_ON_PAGE)}
          />
        )}
      </div>
      {under}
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
  const marks = useMarks();
  return (
    <div
      data-page-list='[data-todo-open][aria-current="true"]'
      className={GROUP_PAD}
      {...LIST_KEYS}
    >
      <SkipTarget />
      {sections.map((section) => (
        <section
          key={section.key}
          aria-label={section.label ?? TODO_PAGE}
          data-todo-section={section.key}
          className={GROUP_SECTION}
        >
          {section.label !== null && (
            <h2
              data-todo-session={section.session?.id}
              className={cn(LIST_HEADING, '[&_a]:text-inherit')}
            >
              <span className="min-w-0 truncate">
                {section.session ? <Source session={section.session} inMenu /> : section.label}
              </span>
              <span className="shrink-0 font-normal tabular-nums">{section.lines.length}</span>
              {section.reason && (
                <span data-todo-reason="" className="ml-auto shrink-0 pl-2 font-normal">
                  {section.reason}
                </span>
              )}
            </h2>
          )}
          <ul className={GROUP_ROWS}>
            {section.lines.map((line) => (
              <LineRow
                key={line.key}
                line={line}
                // Its session is said once: by the heading over it, else on the line.
                named={section.session === undefined}
                look={look}
                marks={marks}
              />
            ))}
          </ul>
        </section>
      ))}
      {children}
    </div>
  );
}
