// The parts of an action item or a question, the same wherever it shows: where it comes from, where
// it is done, its text to use, its answer box, its history, and a button with its key. To do's
// detail (todo-detail.tsx) and the rows of a session's page and the home pane (todo-row.tsx) draw
// them.
import type { TodoItem, TodoSession, TodoView } from '@shared/types';
import { Link } from '@tanstack/react-router';
import {
  AlarmClock,
  Check,
  CheckCheck,
  ChevronDown,
  CircleCheck,
  ClipboardCopy,
  Copy,
  ExternalLink,
  History,
  LayoutGrid,
  type LucideIcon,
  Pencil,
  RotateCcw,
  SquareTerminal,
  Undo2,
  X,
} from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { DraftBlock } from '@/components/draft-block';
import { OutLink } from '@/components/out-link';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { ChangeAnswer } from '@/features/answers/change-answer';
import { deliveryWord } from '@/lib/answers';
import { ago } from '@/lib/format';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { ANSWER, HISTORY, SETTLED_WHY } from '@/lib/glossary-todo';
import type { ShortcutId } from '@/lib/keymap';
import { keyHint, keyShortcut } from '@/lib/row-menu';
import { AUTHOR, expiryText, purgeText, settledText, todoSessionTitle } from '@/lib/todo';
import { type TodoAction, whereLink, whereWords } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { TodoHistory } from './todo-history';

const DAY = 86_400_000;

/** The icons of an item's menu entries, wherever its menu opens. */
export const TODO_ICONS: Partial<Record<TodoAction, LucideIcon>> = {
  session: LayoutGrid,
  terminal: SquareTerminal,
  link: ExternalLink,
  close: Check,
  drop: X,
  reopen: RotateCcw,
  change: Pencil,
  default: CheckCheck,
  later: AlarmClock,
  back: Undo2,
  select: CircleCheck,
  copyText: Copy,
  copyDraft: ClipboardCopy,
};

/** A detail's row of buttons and links: on a phone each takes a finger, as an answer's buttons do. */
export const ACT_ROW = 'flex flex-wrap items-center gap-1.5 phone:*:min-h-11';

/** A key as a button shows it after its word; a touch screen has none. */
export function KeyMark({ shortcut, filled = false }: { shortcut: ShortcutId; filled?: boolean }) {
  return (
    <Kbd
      aria-hidden="true"
      className={cn(
        '-mr-1 pointer-coarse:hidden',
        filled ? 'bg-black/20 text-current' : 'bg-fill text-muted-foreground',
      )}
    >
      {keyHint({ shortcut })}
    </Kbd>
  );
}

/**
 * One act of the chosen line, as a button that shows its key. `act` names it for the page's keys,
 * which press it (use-todo-keys.ts): so no key does what no button shows.
 */
export function ActButton({
  act,
  label,
  shortcut,
  icon: Icon,
  main = false,
  disabled,
  className,
  onClick,
}: {
  act: string;
  label: string;
  shortcut?: ShortcutId;
  icon?: LucideIcon;
  /** The one filled button of the detail. */
  main?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={main ? 'default' : 'outline'}
      data-act={act}
      disabled={disabled}
      className={className}
      aria-keyshortcuts={shortcut ? keyShortcut({ shortcut }) : undefined}
      onClick={onClick}
    >
      {Icon && <Icon aria-hidden="true" />}
      {label}
      {shortcut && <KeyMark shortcut={shortcut} filled={main} />}
    </Button>
  );
}

/** "Open the session", on `o`: its terminal where Vitrine runs it, else its page. */
export function OpenSessionButton({
  id,
  hostedId,
}: {
  id: string;
  hostedId: string | null | undefined;
}) {
  const words = (
    <>
      <SquareTerminal aria-hidden="true" />
      {ANSWER.openSession}
      <KeyMark shortcut="todo.session" />
    </>
  );
  return (
    <Button asChild size="sm" variant="outline" className="text-foreground no-underline">
      {hostedId ? (
        <Link to="/sessions/{-$id}" params={{ id: hostedId }} data-act="session">
          {words}
        </Link>
      ) : (
        <Link to="/s/$id" params={{ id }} data-act="session">
          {words}
        </Link>
      )}
    </Button>
  );
}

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
          {title.ticket && `${title.ticket} `}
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
            'inline-flex shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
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
export function Where({ where }: { where: string }) {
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

/** Who changed it last and when, when it expires or goes for good, and its versions. */
function TodoMeta({
  item,
  now,
  history,
  onHistory,
}: {
  item: TodoItem;
  now: number;
  history: boolean;
  onHistory: () => void;
}) {
  const historyId = useId();
  const r = item.record;
  const purge = purgeText(item.purgeAt, now);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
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
          onClick={onHistory}
          className="-ml-2 h-7 px-2 text-muted-foreground text-xs"
        >
          <History aria-hidden="true" />
          {HISTORY}, {item.versions} {item.versions === 1 ? 'version' : 'versions'}
          <ChevronDown aria-hidden="true" className={cn(history && 'rotate-180')} />
        </Button>
      </div>
      <div id={historyId} hidden={!history}>
        {history && <TodoHistory recordId={r.id} />}
      </div>
    </>
  );
}

/**
 * What an item holds under its title: where to do it, why, the text to use, a question's card with
 * its answer box, how it was settled, then who changed it and its history. `actions`: its buttons,
 * in one row with the answer's own on an open question.
 */
export function TodoBody({
  item,
  view,
  now,
  onHome = false,
  where = true,
  actions,
  history,
  onHistory,
}: {
  item: TodoItem;
  view: TodoView;
  now: number;
  onHome?: boolean;
  /** Where to do it; false where the line of its kind says it already. */
  where?: boolean;
  actions?: ReactNode;
  history: boolean;
  onHistory: () => void;
}) {
  const r = item.record;
  // How it was settled, from its record: "Answered in the chat", "Dropped by the session".
  const settled = settledText(r);
  const asks = r.kind === 'question' && r.state === 'open';
  return (
    <>
      {where && r.kind === 'action' && r.where && (
        <p className="flex min-w-0 text-sm">
          <Where where={r.where} />
        </p>
      )}
      {r.kind === 'action' && r.why && <p className="text-muted-foreground text-sm">{r.why}</p>}
      {r.kind === 'action' && r.draft && (
        <DraftBlock text={r.draft} className="max-w-3xl rounded-md bg-(--code-bg)" />
      )}
      {r.kind === 'question' && r.answer && (
        <p className="text-sm">
          <span className="text-muted-foreground">Answer: </span>
          {r.answer}
        </p>
      )}
      {r.kind === 'question' && (r.state !== 'open' || onHome) && r.defaultAction && (
        <p className="text-muted-foreground text-sm">If nobody answers: {r.defaultAction}</p>
      )}
      {/* An open question: its card, with what the session sent to decide by and the box. */}
      {asks && (
        <QuestionAnswerBox
          question={r}
          target={view === 'open' ? item.session : null}
          className="max-w-3xl"
          more={actions}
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
      {r.kind === 'question' && r.state === 'answered' && (
        <ChangeAnswer question={r} target={item.session} fixed={item.fixed} className="max-w-3xl" />
      )}
      {actions && !(asks && view === 'open') && <div className={ACT_ROW}>{actions}</div>}
      <TodoMeta item={item} now={now} history={history} onHistory={onHistory} />
    </>
  );
}
