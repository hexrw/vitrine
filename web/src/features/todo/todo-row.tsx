// One action item or question as a row with its controls: on To do, and on its own session's page
// (the answer block of its Overview), the same component with the same functions.
import type { TodoItem, TodoSession, TodoView } from '@shared/types';
import { Link } from '@tanstack/react-router';
import {
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardCopy,
  Copy,
  ExternalLink,
  History,
  LayoutGrid,
  type LucideIcon,
  MessageCircleQuestion,
  RotateCcw,
  SquareTerminal,
  X,
} from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { DraftBlock } from '@/components/draft-block';
import { OutLink } from '@/components/out-link';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { viewer } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { usePhoneLayout } from '@/hooks/use-phone';
import { deliveryWord } from '@/lib/answers';
import { ago } from '@/lib/format';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  ACTION_KIND,
  DROP,
  HISTORY,
  MARK_ANSWERED,
  MARK_DONE,
  QUESTION,
  REOPEN,
  SESSION_ENDED,
  SETTLED_WHY,
  TODO_FOLD,
} from '@/lib/glossary-todo';
import { menuIn } from '@/lib/modes';
import {
  AUTHOR,
  expiryText,
  purgeText,
  sessionEnded,
  settledText,
  todoSessionTitle,
} from '@/lib/todo';
import { type TodoAction, todoMain, todoMenu, whereLink, whereWords } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { TodoHistory } from './todo-history';
import type { TodoRunner } from './todo-run';

const DAY = 86_400_000;

/** The icons of an item's menu entries, wherever its menu opens. */
export const TODO_ICONS: Partial<Record<TodoAction, LucideIcon>> = {
  session: LayoutGrid,
  terminal: SquareTerminal,
  link: ExternalLink,
  close: Check,
  drop: X,
  reopen: RotateCcw,
  select: CircleCheck,
  copyText: Copy,
  copyDraft: ClipboardCopy,
};

export { todoSessionTitle as sessionLabel };

/**
 * Where the item comes from: its session's page and, when Vitrine runs it, its terminal. With the
 * terminal in the row's menu too (`inMenu`), a phone shows the one link, tall enough for a finger.
 */
export function Source({ session, inMenu = false }: { session: TodoSession; inMenu?: boolean }) {
  const title = todoSessionTitle(session);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <Link
        to="/s/$id"
        params={{ id: session.id }}
        data-touch={inMenu ? undefined : ''}
        className={cn(
          'min-w-0 text-foreground no-underline hover:underline',
          inMenu && 'phone:leading-11',
        )}
      >
        {/* Cut inside the link: its touch area is wider than its words. */}
        <span className="block truncate">
          {title.ticket && <span className="mr-1 font-medium">{title.ticket}</span>}
          {title.name}
        </span>
      </Link>
      {session.hostedId && (
        <Link
          to="/sessions/{-$id}"
          params={{ id: session.hostedId }}
          aria-label={`Open its terminal in ${SESSIONS_PAGE}`}
          title={`Open its terminal in ${SESSIONS_PAGE}`}
          className={cn(
            'inline-flex shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
            inMenu && 'phone:hidden',
          )}
        >
          <SquareTerminal aria-hidden="true" className="size-3.5" />
        </Link>
      )}
    </span>
  );
}

/** Where to do it: a link when it is a web address, the words otherwise. */
function Where({ where }: { where: string }) {
  const url = whereLink(where);
  return url ? (
    <OutLink
      url={url}
      title={url}
      className="inline-flex min-w-0 max-w-full items-center gap-1"
      linkClassName="text-link no-underline hover:underline"
      icon={<ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />}
    >
      <span className="truncate">{whereWords(url)}</span>
    </OutLink>
  ) : (
    <span className="break-words">{where}</span>
  );
}

/**
 * One action item or question with its controls: Mark done (Mark answered) and Drop, or Reopen,
 * its answer box while it is an open question, its history, and its menu (a right-click, the menu
 * key, Shift+F10, a long press or its "more" button). On To do (`place` 'todo') it can be chosen
 * and names its session, unless it stands under its session's heading; on its own session's page
 * ('session') it does neither. On a phone an open item of To do comes in short: its title in at
 * most three lines, a line of why, its main button (todoMain; Answer for a question) and Show more,
 * which unfolds the rest of it with every button.
 */
export function TodoRow({
  item,
  view,
  now,
  run,
  busy,
  place = 'todo',
  named = true,
  selected = false,
  onSelect,
  line,
  open = true,
}: {
  item: TodoItem;
  view: TodoView;
  now: number;
  /** Runs its actions (useTodoRun): its buttons, its menu and the palette call the same. */
  run: TodoRunner;
  busy: boolean;
  /** To do, its own session's page, or the Sessions page's home pane (named, never chosen). */
  place?: 'todo' | 'session' | 'home';
  /** To do's: whether it says its session, which a heading over it may have said already. */
  named?: boolean;
  selected?: boolean;
  onSelect?: (on: boolean) => void;
  /** Its one line (the home pane's, a closed item's); the rest shows under it while `open`. */
  line?: ReactNode;
  open?: boolean;
}) {
  const modes = useMode();
  const [history, setHistory] = useState(false);
  const r = item.record;
  const onTodo = place === 'todo';
  // In short on a phone until unfolded. Once unfolded its parts stay, only hidden when it folds
  // again, so an answer half written is still there.
  const short = usePhoneLayout() && onTodo && view === 'open' && !line;
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  const folded = short && unfolded !== true;
  const asks = r.kind === 'question';
  const onHome = place === 'home';
  // Its menu: a right-click, the menu key, Shift+F10, a long press or its "more" button.
  const menu = useRowMenu<TodoItem>((a, b) => a.record.id === b.record.id);
  const act = (id: TodoAction) => {
    if (id === 'select') onSelect?.(!selected);
    else if (id === 'history') setHistory((on) => !on);
    else run(item, id);
  };
  // On a phone a swipe to the left does its main action (To do's rows alone).
  const main = onTodo && view === 'open' ? todoMain(item, now) : null;
  const swipe = useRowSwipe(
    main && {
      label: main.label,
      icon: main.id === 'drop' ? X : Check,
      acts: main.undone,
      busy,
      run: () => act(main.id),
    },
    menu.triggers(item),
  );
  const titleId = useId();
  const historyId = useId();
  const restId = useId();
  const kindLabel = r.kind === 'action' ? ACTION_KIND[r.actionKind] : QUESTION;
  // How it was settled, from its record: "Answered in the chat", "Dropped by the session".
  const settled = settledText(r);
  // An open item of a session that has ended: marked, with Drop first.
  const ended = view === 'open' && r.state === 'open' && sessionEnded(item.session);
  const purge = purgeText(item.purgeAt, now);
  const closeButton = (
    <Button
      size="sm"
      variant={ended ? 'ghost' : 'secondary'}
      disabled={busy}
      onClick={() => act('close')}
    >
      <Check aria-hidden="true" />
      {r.kind === 'question' ? MARK_ANSWERED : MARK_DONE}
    </Button>
  );
  const dropButton = (
    <Button
      size="sm"
      variant={ended ? 'secondary' : 'ghost'}
      disabled={busy}
      onClick={() => act('drop')}
    >
      <X aria-hidden="true" />
      {DROP}
    </Button>
  );
  // One button for both ways, in one place, so it keeps the focus as it changes.
  const foldButton = (
    <Button
      size="sm"
      variant={folded && asks && !ended ? 'secondary' : 'ghost'}
      aria-expanded={!folded}
      aria-controls={restId}
      data-todo-fold=""
      onClick={() => setUnfolded(folded)}
    >
      {folded && asks && <MessageCircleQuestion aria-hidden="true" />}
      {folded ? (asks ? TODO_FOLD.answer : TODO_FOLD.more) : TODO_FOLD.less}
    </Button>
  );
  const more = (
    <MoreButton
      name={r.text}
      expanded={menu.isOpenFor(item)}
      onOpen={(button) => menu.openAt(item, button, 'button')}
      className={cn('pointer-coarse:size-11', short && 'ml-auto')}
    />
  );
  return (
    <>
      <li
        data-todo={r.id}
        aria-labelledby={open ? titleId : undefined}
        aria-label={open ? undefined : r.text}
        className={cn(
          'group/row grid grid-cols-[auto_minmax(0,1fr)] px-4 sm:px-5',
          line ? 'py-2' : 'py-3.5',
          // The column gap only beside a checkbox: without one the row starts on the card's edge.
          view === 'open' && onTodo && 'gap-x-3',
        )}
        {...swipe.row}
      >
        {swipe.strip}
        {line && (
          <div className="col-span-2 flex min-w-0 items-center gap-1">
            {line}
            {more}
          </div>
        )}
        {view === 'open' && onTodo ? (
          <Checkbox
            checked={selected}
            onCheckedChange={(on) => onSelect?.(on === true)}
            aria-label={`Select “${r.text}”`}
            className="mt-1"
          />
        ) : (
          <span className="w-0" />
        )}
        {/* One column that may shrink below its words' widest line, so large text wraps. */}
        <div
          hidden={!open}
          className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2', line && 'pt-2 pb-1.5')}
        >
          {/* On the home pane its session comes first: the card's first stop, Enter opens it. */}
          {onHome && !line && (
            <p className="flex min-w-0 text-sm">
              <Source session={item.session} />
            </p>
          )}
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="grid min-w-0 flex-[1_1_18rem] gap-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
                <Badge variant="secondary" className="gap-1">
                  {r.kind === 'question' && (
                    <MessageCircleQuestion aria-hidden="true" className="size-3" />
                  )}
                  {kindLabel}
                </Badge>
                {r.kind === 'action' && r.to && <span>to {r.to}</span>}
                {settled && r.closedAt !== null && (
                  <span className="font-medium text-foreground">
                    {settled.label} {ago(r.closedAt, now)}
                  </span>
                )}
                {ended && <span>{SESSION_ENDED}</span>}
              </p>
              <h3
                id={titleId}
                className={cn('break-words type-card-title leading-6', folded && 'line-clamp-3')}
              >
                {r.text}
              </h3>
              {folded && r.kind === 'action' && r.why && (
                <p className="line-clamp-1 text-muted-foreground text-sm">{r.why}</p>
              )}
            </div>
            <div
              className={cn(
                'flex flex-wrap items-center gap-1.5 sm:ml-auto',
                short ? 'w-full' : 'shrink-0',
              )}
            >
              {short ? (
                <>
                  {ended && dropButton}
                  {(!folded || !(ended || asks)) && closeButton}
                  {!folded && !ended && dropButton}
                  {foldButton}
                </>
              ) : view === 'open' ? (
                ended ? (
                  <>
                    {dropButton}
                    {closeButton}
                  </>
                ) : (
                  <>
                    {closeButton}
                    {dropButton}
                  </>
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
          <div id={restId} hidden={folded} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            {(!short || unfolded !== null) && (
              <>
                {r.kind === 'action' && r.where && (
                  <p className="flex min-w-0 text-sm">
                    <Where where={r.where} />
                  </p>
                )}
                {r.kind === 'action' && r.why && (
                  <p className="text-muted-foreground text-sm">{r.why}</p>
                )}
                {r.kind === 'action' && r.draft && (
                  <DraftBlock text={r.draft} className="max-w-3xl" />
                )}
                {r.kind === 'question' && r.answer && (
                  <p className="text-sm">
                    <span className="text-muted-foreground">Answer: </span>
                    {r.answer}
                  </p>
                )}
                {r.kind === 'question' && (r.state !== 'open' || onHome) && r.defaultAction && (
                  <p className="text-muted-foreground text-sm">
                    If nobody answers: {r.defaultAction}
                  </p>
                )}
                {/* An open question: its card, with what the session sent to decide by and the box. */}
                {r.kind === 'question' && r.state === 'open' && (
                  <QuestionAnswerBox
                    question={r}
                    target={view === 'open' ? item.session : null}
                    className="max-w-3xl"
                  />
                )}
                {settled?.why && (
                  <p className="text-muted-foreground text-sm">
                    {SETTLED_WHY}: {settled.why}
                  </p>
                )}
                {r.kind === 'question' && r.state === 'answered' && r.delivery && (
                  <p className="text-muted-foreground text-xs">{deliveryWord(r.delivery)}</p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                  {onTodo && named && <Source session={item.session} inMenu />}
                  <span>
                    {AUTHOR[r.updatedBy]}, {ago(r.updatedAt, now)}
                  </span>
                  {item.expiresAt !== null && (
                    <span className={cn(item.expiresAt - now < 3 * DAY && 'text-waiting-ink')}>
                      {expiryText(item.expiresAt, now)}
                    </span>
                  )}
                  {purge && <span>{purge}</span>}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={history}
                    aria-controls={historyId}
                    onClick={() => setHistory((on) => !on)}
                    className="-ml-2 h-7 px-2 text-muted-foreground text-xs"
                  >
                    <History aria-hidden="true" />
                    {HISTORY}, {item.versions} {item.versions === 1 ? 'version' : 'versions'}
                    <ChevronDown
                      aria-hidden="true"
                      className={cn('transition-transform', history && 'rotate-180')}
                    />
                  </Button>
                </div>
                <div id={historyId} hidden={!history}>
                  {history && <TodoHistory recordId={r.id} />}
                </div>
              </>
            )}
          </div>
        </div>
      </li>
      {/* Beside the row, not in it: the menu's own clicks and keys are not the row's. */}
      <RowMenu menu={menu} label={() => ROW_MENU.menuFor(r.text)}>
        {() => (
          <MenuEntries<TodoAction>
            entries={menuIn(
              todoMenu(item, { view, selected, history, busy, place, viewer: viewer() }),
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
