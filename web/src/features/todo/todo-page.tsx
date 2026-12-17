import type { SessionCard, TodoDialog, TodoItem, TodoSession, TodoView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  BellPlus,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardCopy,
  Copy,
  ExternalLink,
  History,
  LayoutGrid,
  ListChecks,
  MessageCircleQuestion,
  RotateCcw,
  SquareTerminal,
  X,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { boardQuery, settingsQuery, todoQuery } from '@/api/queries';
import { useCloseOlder, useCloseTodo, useReopen } from '@/api/todo';
import { DraftBlock } from '@/components/draft-block';
import { EmptyState } from '@/components/empty-state';
import { oneTabStop } from '@/components/one-tab-stop';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { SkipTarget } from '@/components/skip-links';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { DialogAnswerBox, OpenSession, SessionDialogBox } from '@/features/answers/dialog-box';
import { WaitingAnswers } from '@/features/answers/waiting-answers';
import { HeldRequest } from '@/features/chat/held-request';
import { toastFailure } from '@/features/errors/toast-failure';
import { Chips } from '@/features/session/insights/parts';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { deliveryWord, waitingBySession } from '@/lib/answers';
import { ago } from '@/lib/format';
import { CHECK_STATE, SESSIONS_PAGE, TODO_PAGE, WAITING_FOR_CHECK } from '@/lib/glossary';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMINDERS } from '@/lib/glossary-reminders';
import {
  ACTION_KIND,
  ANSWER,
  DROP,
  HISTORY,
  MARK_ANSWERED,
  MARK_DONE,
  OPEN_CHECKS,
  QUESTION,
  REOPEN,
  TODO_STATE,
  TODO_VIEW,
} from '@/lib/glossary-todo';
import { displayTitle } from '@/lib/names';
import { focusAfter } from '@/lib/row-menu';
import {
  AUTHOR,
  expiryText,
  FILTER_LABEL,
  filterCounts,
  filterTodo,
  GROUP_BY_LABEL,
  groupTodo,
  keepSelected,
  parseFilter,
  parseGroupBy,
  purgeText,
  type TodoGroupBy,
} from '@/lib/todo';
import { type TodoAction, todoMenu } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { openRemind } from '../reminders/remind-store';
import { ReminderList } from '../reminders/reminder-rows';
import { copyText } from '../terminal/clipboard';
import { TodoHistory } from './todo-history';

const DAY = 86_400_000;

const sessionLabel = (session: TodoSession) =>
  displayTitle({
    id: session.id,
    givenTitle: session.givenTitle,
    name: session.name ?? session.summary,
    cwd: null,
    ticket: session.ticket,
  });

/** Where the item comes from: its session's page and, when Vitrine runs it, its terminal. */
function Source({ session }: { session: TodoSession }) {
  const title = sessionLabel(session);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <Link
        to="/s/$id"
        params={{ id: session.id }}
        className="min-w-0 truncate text-foreground no-underline hover:underline"
      >
        {title.ticket && <span className="mr-1 font-medium">{title.ticket}</span>}
        {title.name}
      </Link>
      {session.hostedId && (
        <Link
          to="/sessions/{-$id}"
          params={{ id: session.hostedId }}
          aria-label={`Open its terminal in ${SESSIONS_PAGE}`}
          title={`Open its terminal in ${SESSIONS_PAGE}`}
          className="inline-flex shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <SquareTerminal aria-hidden="true" className="size-3.5" />
        </Link>
      )}
    </span>
  );
}

/** Where to do it: a link when it is a web address, the words otherwise. */
function Where({ where }: { where: string }) {
  const url = /^https?:\/\/\S+$/i.test(where.trim());
  return url ? (
    <a
      href={where.trim()}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 max-w-full items-center gap-1 text-link no-underline hover:underline"
    >
      <span className="truncate">{where.trim()}</span>
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  ) : (
    <span className="break-words">{where}</span>
  );
}

function TodoRow({
  item,
  view,
  now,
  selected,
  onSelect,
  onClose,
  onReopen,
  busy,
}: {
  item: TodoItem;
  view: TodoView;
  now: number;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onClose: (item: TodoItem, state: 'done' | 'dropped') => void;
  onReopen: (item: TodoItem) => void;
  busy: boolean;
}) {
  const [history, setHistory] = useState(false);
  const r = item.record;
  const navigate = useNavigate();
  // Its menu: a right-click, the menu key, Shift+F10, a long press or its "more" button.
  const menu = useRowMenu<TodoItem>((a, b) => a.record.id === b.record.id);
  const run = (id: TodoAction) => {
    switch (id) {
      case 'session':
        void navigate({ to: '/s/$id', params: { id: item.session.id } });
        return;
      case 'terminal':
        if (item.session.hostedId) {
          void navigate({ to: '/sessions/{-$id}', params: { id: item.session.hostedId } });
        }
        return;
      case 'close':
        onClose(item, 'done');
        return;
      case 'drop':
        onClose(item, 'dropped');
        return;
      case 'reopen':
        onReopen(item);
        return;
      case 'select':
        onSelect(!selected);
        return;
      case 'history':
        setHistory((on) => !on);
        return;
      case 'copyText':
        copyText(r.text, ROW_MENU.what.text);
        return;
      case 'copyDraft':
        if (r.kind === 'action' && r.draft) copyText(r.draft, ROW_MENU.what.draft);
        return;
    }
  };
  const titleId = useId();
  const historyId = useId();
  const kindLabel = r.kind === 'action' ? ACTION_KIND[r.actionKind] : QUESTION;
  const closedWord = TODO_STATE[r.state];
  const purge = purgeText(item.purgeAt, now);
  return (
    <>
      <li
        data-todo={r.id}
        aria-labelledby={titleId}
        className="group/row grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-4 py-3.5 sm:px-5"
        {...menu.triggers(item)}
      >
        {view === 'open' ? (
          <Checkbox
            checked={selected}
            onCheckedChange={(on) => onSelect(on === true)}
            aria-label={`Select “${r.text}”`}
            className="mt-1"
          />
        ) : (
          <span className="w-0" />
        )}
        {/* One column that may shrink below its words' widest line, so large text wraps. */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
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
                {closedWord && (
                  <span className="font-medium text-foreground">
                    {closedWord}
                    {r.closedAt !== null &&
                      ` ${ago(r.closedAt, now)}${r.closedBy && r.closedBy !== 'system' ? ` by ${AUTHOR[r.closedBy].toLowerCase()}` : ''}`}
                  </span>
                )}
              </p>
              <h3 id={titleId} className="break-words font-medium text-[0.9375rem] leading-6">
                {r.text}
              </h3>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:ml-auto">
              {view === 'open' ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => onClose(item, 'done')}
                  >
                    <Check aria-hidden="true" />
                    {r.kind === 'question' ? MARK_ANSWERED : MARK_DONE}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onClose(item, 'dropped')}
                  >
                    <X aria-hidden="true" />
                    {DROP}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => onReopen(item)}
                >
                  <RotateCcw aria-hidden="true" />
                  {REOPEN}
                </Button>
              )}
              <MoreButton
                name={r.text}
                expanded={menu.isOpenFor(item)}
                onOpen={(button) => menu.openAt(item, button, 'button')}
                className="pointer-coarse:size-11"
              />
            </div>
          </div>
          {r.kind === 'action' && r.where && (
            <p className="flex min-w-0 text-sm">
              <Where where={r.where} />
            </p>
          )}
          {r.kind === 'action' && r.why && <p className="text-muted-foreground text-sm">{r.why}</p>}
          {r.kind === 'action' && r.draft && <DraftBlock text={r.draft} className="max-w-3xl" />}
          {r.kind === 'question' && r.answer && (
            <p className="text-sm">
              <span className="text-muted-foreground">Answer: </span>
              {r.answer}
            </p>
          )}
          {r.kind === 'question' && r.state !== 'open' && r.defaultAction && (
            <p className="text-muted-foreground text-sm">If nobody answers: {r.defaultAction}</p>
          )}
          {/* An open question: its card, with what the session sent to decide by and the box. */}
          {r.kind === 'question' && r.state === 'open' && (
            <QuestionAnswerBox
              question={r}
              target={view === 'open' ? item.session : null}
              className="max-w-3xl"
            />
          )}
          {r.kind === 'question' && r.state === 'answered' && r.delivery && (
            <p className="text-muted-foreground text-xs">{deliveryWord(r.delivery)}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
            <Source session={item.session} />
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
        </div>
      </li>
      {/* Beside the row, not in it: the menu's own clicks and keys are not the row's. */}
      <RowMenu menu={menu} label={() => ROW_MENU.menuFor(r.text)}>
        {() => (
          <MenuEntries<TodoAction>
            entries={todoMenu(item, { view, selected, history, busy })}
            run={run}
            icons={{
              session: LayoutGrid,
              terminal: SquareTerminal,
              close: Check,
              drop: X,
              reopen: RotateCcw,
              select: CircleCheck,
              copyText: Copy,
              copyDraft: ClipboardCopy,
            }}
          />
        )}
      </RowMenu>
    </>
  );
}

/** "2 ran, 1 seen, 1 not checked": what a session's checks say, in a few words. */
function checkCounts(s: SessionCard): string {
  const c = s.checks;
  if (!c) return '';
  return [
    [c.ran, 'ran'],
    [c.seen, 'seen'],
    [c.read, 'read only'],
    [c.notChecked, 'not checked'],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, what]) => `${n} ${what}`)
    .join(', ');
}

/**
 * Sessions that reported their work done and that the owner has not looked at: each opens its
 * Verified block, where "Looks right" and "Not right" are.
 */
function WaitingForCheck({ sessions, now }: { sessions: readonly SessionCard[]; now: number }) {
  return (
    <section aria-label={WAITING_FOR_CHECK} className="grid gap-2">
      <h2 className="px-1 font-semibold text-muted-foreground text-sm">
        {WAITING_FOR_CHECK} <span className="font-normal tabular-nums">{sessions.length}</span>
      </h2>
      <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {sessions.map((s) => {
          const title = displayTitle(s);
          return (
            <li
              key={s.id}
              data-check-session={s.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5"
            >
              <div className="grid min-w-0 flex-[1_1_18rem] gap-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
                  <Badge variant="secondary" className="gap-1">
                    <CircleCheck aria-hidden="true" className="size-3" />
                    {s.checks ? CHECK_STATE[s.checks.state] : ''}
                  </Badge>
                  <span>{checkCounts(s)}</span>
                </p>
                <h3 className="break-words font-medium text-[0.9375rem] leading-6">
                  <Link
                    to="/s/$id"
                    params={{ id: s.id }}
                    hash="verified"
                    className="text-foreground no-underline hover:underline"
                  >
                    {title.ticket && (
                      <span className="mr-1.5 text-muted-foreground">{title.ticket}</span>
                    )}
                    {title.name}
                  </Link>
                </h3>
                <p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs">
                  {s.project && <span>{s.project}</span>}
                  {s.checks && <span>{ago(s.checks.at, now)}</span>}
                </p>
              </div>
              <Button asChild size="sm" variant="secondary" className="sm:ml-auto">
                <Link to="/s/$id" params={{ id: s.id }} hash="verified">
                  {OPEN_CHECKS}
                </Link>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Answers given here that wait for their session's next prompt (or are being sent), per session. */
function AnswersOnTheirWay({ items }: { items: readonly TodoItem[] }) {
  const groups = waitingBySession(items);
  if (groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <section aria-label={ANSWER.waitingShort(total)} className="grid gap-2">
      <h2 className="px-1 font-semibold text-muted-foreground text-sm">
        {ANSWER.waitingShort(total)}
      </h2>
      <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {groups.map((group) => {
          const first = group.items[0];
          if (!first) return null;
          return (
            <li key={group.sessionId} className="grid gap-2 px-4 py-3.5 sm:px-5">
              <p className="text-muted-foreground text-xs">
                <Source session={first.session} />
              </p>
              <WaitingAnswers items={group.items} target={first.session} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Answers left for sessions that are gone (archived, or their folder removed): no open item, as
 * they wait for no prompt; apart, quiet, each with Withdraw (`vitrine answer --withdraw` too).
 */
function AnswersLeftBehind({ items }: { items: readonly TodoItem[] }) {
  const groups = waitingBySession(items);
  if (groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <section aria-label={ANSWER.left(total)} data-answers-left="" className="grid gap-2">
      <h2 className="px-1 font-semibold text-muted-foreground text-sm">{ANSWER.left(total)}</h2>
      <p className="px-1 text-muted-foreground text-xs">{ANSWER.leftNote}</p>
      <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {groups.map((group) => {
          const first = group.items[0];
          if (!first) return null;
          return (
            <li key={group.sessionId} className="grid gap-2 px-4 py-3.5 sm:px-5">
              <p className="text-muted-foreground text-xs">
                <Source session={first.session} />
              </p>
              <WaitingAnswers
                items={group.items}
                target={first.session}
                gone={first.session.gone ?? 'archived'}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What a dialog the board does not answer waits for, and the way to its session. */
function DialogWait({ dialog: d }: { dialog: TodoDialog }) {
  return (
    <div className="grid gap-2">
      <p className="font-medium text-waiting-ink">
        {d.kind === 'permission' ? ANSWER.permission : ANSWER.otherWait}
        {d.tool && <span className="text-foreground">: {d.tool}</span>}
      </p>
      {d.action && <p className="break-words text-muted-foreground text-sm">{d.action}</p>}
      <OpenSession hostedId={d.session.hostedId} />
    </div>
  );
}

/**
 * Claude Code's own dialogs that sessions wait on now: a question dialog with its answer box
 * (answered in the session's terminal after a check of its screen), a permission prompt or
 * anything else with a way to the session.
 */
function NativeDialogs({ dialogs }: { dialogs: readonly TodoDialog[] }) {
  return (
    <section aria-label={ANSWER.dialogs} className="grid gap-2">
      <h2 className="px-1 font-semibold text-muted-foreground text-sm">
        {ANSWER.dialogs} <span className="font-normal tabular-nums">{dialogs.length}</span>
      </h2>
      <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {dialogs.map((d) => (
          <li
            key={d.session.id}
            data-native-dialog={d.session.id}
            className="grid gap-2 px-4 py-3.5 sm:px-5"
          >
            <p className="text-muted-foreground text-xs">
              <Source session={d.session} />
            </p>
            {/* A held request's card (the chat view's), else the dialog read from the screen. */}
            <HeldRequest
              sessionId={d.session.id}
              className="max-w-3xl"
              fallback={
                d.kind === 'question' && d.asking ? (
                  <DialogAnswerBox
                    sessionId={d.session.id}
                    asking={d.asking}
                    target={d.session}
                    className="max-w-3xl"
                  />
                ) : d.kind === 'other' && d.session.hostedState === 'running' ? (
                  <SessionDialogBox
                    sessionId={d.session.id}
                    className="max-w-3xl"
                    fallback={<DialogWait dialog={d} />}
                  />
                ) : (
                  <DialogWait dialog={d} />
                )
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Drops everything nobody changed in N days, after saying how many that is. */
function CloseOlder({ items, now }: { items: readonly TodoItem[]; now: number }) {
  const id = useId();
  const [days, setDays] = useState('14');
  const closeOlder = useCloseOlder();
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 3650;
  const count = valid ? items.filter((i) => i.record.updatedAt < now - n * DAY).length : 0;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={items.length === 0}>
          <ListChecks aria-hidden="true" />
          <span className="max-sm:hidden">Close older items</span>
          <span className="sm:hidden">Older</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Drop everything older?</AlertDialogTitle>
          <AlertDialogDescription>
            Open items nobody changed in this many days are dropped as no longer needed. They stay
            in {TODO_VIEW.closed} until they go for good, and can be reopened there.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={id}>Not changed in</Label>
          <div className="flex items-center gap-2">
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={3650}
              value={days}
              aria-invalid={!valid}
              onChange={(event) => setDays(event.target.value)}
              className="h-8 w-24 text-right tabular-nums"
            />
            <span className="text-muted-foreground">days</span>
          </div>
          <p role="status" className="text-muted-foreground text-sm">
            {valid
              ? `${count} ${count === 1 ? 'item' : 'items'} would be dropped.`
              : 'Enter a whole number of days from 1 to 3,650.'}
          </p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!valid || count === 0}
            onClick={() =>
              closeOlder.mutate(n, {
                onSuccess: ({ closed }) =>
                  toast.success(`Dropped ${closed} ${closed === 1 ? 'item' : 'items'}`),
                onError: (error) => toastFailure('Could not drop them', error),
              })
            }
          >
            Drop {count} {count === 1 ? 'item' : 'items'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The items are one Tab stop: ↑ ↓ move between them, Tab walks the one in focus, then out. */
const TODO_KEYS = oneTabStop({
  items: '[data-todo]',
  keepTab: '[data-todo]',
});

/**
 * What every session needs the owner to do outside the chat (post a comment, send a message,
 * do something by hand), and the questions they asked: newest change first, grouped by project
 * or ticket, filtered by kind. Each item's draft copies in one click; marking it done here is
 * the owner's doing, and its session is told. The closed view holds what was done, dropped or
 * expired until it goes for good.
 */
export function TodoPage() {
  useDocumentTitle(TODO_PAGE);
  const now = useNow();
  const search = useSearch({ from: '/todo' });
  const navigate = useNavigate({ from: '/todo' });
  const view: TodoView = search.view ?? 'open';
  const filter = parseFilter(search.kind);
  const groupBy = parseGroupBy(search.group);
  const { data } = useQuery(todoQuery(view));
  const expiryDays = useQuery(settingsQuery).data?.settings.todoExpiryDays ?? data?.expiryDays;
  // Sessions reported done that wait for the owner's look, newest first, from the board's cards.
  const toCheck =
    useQuery({
      ...boardQuery,
      select: (board) =>
        board.sessions
          .filter((s) => s.checks?.waiting && !s.archived)
          .sort((a, b) => (b.checks?.at ?? 0) - (a.checks?.at ?? 0)),
    }).data ?? [];
  const showChecks = view === 'open' && filter === 'all' && toCheck.length > 0;
  const closeTodo = useCloseTodo();
  const reopen = useReopen();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  const all = data?.items ?? [];
  const items = filterTodo(all, filter);
  const groups = groupTodo(items, groupBy);
  const chosen = keepSelected(selected, items);
  // A selection drops what left the list (closed here or by a session) and resets with the view.
  useEffect(() => {
    if (chosen.length !== selected.size) setSelected(new Set(chosen));
  });

  const set = (patch: { view?: TodoView; kind?: string; group?: TodoGroupBy }) =>
    void navigate({
      search: (prev) => {
        const next = { ...prev, ...patch };
        return {
          view: next.view === 'closed' ? 'closed' : undefined,
          kind: next.kind === 'all' ? undefined : next.kind,
          group: next.group === 'none' ? undefined : next.group,
        };
      },
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  /** Rows left the list: the next one takes the focus (the one before when they were last). */
  const focusNext = (gone: readonly string[]) => {
    const next = focusAfter(
      items.map((i) => i.record.id),
      gone,
    );
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `[data-todo="${CSS.escape(next ?? '')}"] :is(button, a[href], [role="checkbox"])`,
        )
        ?.focus(),
    );
  };
  const close = (ids: string[], state: 'done' | 'dropped', what: string) =>
    closeTodo.mutate(
      { ids, state },
      {
        onSuccess: () => {
          toast.success(`${state === 'done' ? 'Done' : 'Dropped'}: ${what}`);
          focusNext(ids);
        },
        onError: (error) => toastFailure('Could not change it', error),
        onSettled: () => setBusy(null),
      },
    );
  const onClose = (item: TodoItem, state: 'done' | 'dropped') => {
    setBusy(item.record.id);
    close([item.record.id], state, item.record.text);
  };
  const onReopen = (item: TodoItem) => {
    setBusy(item.record.id);
    reopen.mutate(item.record.id, {
      onSuccess: () => {
        toast.success(`Reopened: ${item.record.text}`);
        focusNext([item.record.id]);
      },
      onError: (error) => toastFailure('Could not reopen it', error),
      onSettled: () => setBusy(null),
    });
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allChosen = items.length > 0 && chosen.length === items.length;

  return (
    <PageFrame
      crumb={TODO_PAGE}
      underBoard={false}
      actions={
        // On a phone the two show their icons only, so the header fits 390 px beside Close older.
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="ghost" asChild>
            <Link to="/calendar">
              <CalendarDays aria-hidden="true" className="sm:hidden" />
              <span className="max-sm:sr-only">{REMINDERS.openCalendar}</span>
            </Link>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openRemind()}>
            <BellPlus aria-hidden="true" className="sm:hidden" />
            <span className="max-sm:sr-only">{REMINDERS.remindMe}</span>
          </Button>
          {view === 'open' && data ? <CloseOlder items={items} now={now} /> : null}
        </div>
      }
    >
      <PageTitle>{TODO_PAGE}</PageTitle>
      <p className="mt-1 max-w-[70ch] text-muted-foreground">
        What sessions need you to do outside the chat, and the questions they asked.{' '}
        {expiryDays
          ? `An open item nobody changes for ${expiryDays} days expires.`
          : 'An open item nobody changes for a while expires.'}{' '}
        <Link to="/settings" className="no-underline hover:underline">
          Change how long
        </Link>
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Tabs
          value={view}
          onValueChange={(next) => set({ view: next === 'closed' ? 'closed' : 'open' })}
        >
          <TabsList aria-label="Open or closed">
            <TabsTrigger value="open">{TODO_VIEW.open}</TabsTrigger>
            <TabsTrigger value="closed">{TODO_VIEW.closed}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Chips
          label="Group"
          value={groupBy}
          options={(['none', 'project', 'ticket'] as const).map((g) => ({
            value: g,
            label: GROUP_BY_LABEL[g],
          }))}
          onChange={(group) => set({ group })}
        />
      </div>
      {all.length > 0 && (
        <Chips
          label="Kind"
          value={filter}
          options={filterCounts(all).map((f) => ({
            value: f.filter,
            label: (
              <>
                {FILTER_LABEL[f.filter]}{' '}
                <span className="text-muted-foreground tabular-nums">{f.count}</span>
              </>
            ),
          }))}
          onChange={(kind) => set({ kind })}
          className="mt-3"
        />
      )}

      {showChecks && (
        <div className="mt-4">
          <WaitingForCheck sessions={toCheck} now={now} />
        </div>
      )}

      {view === 'open' && (data?.reminders?.length ?? 0) > 0 && (
        <div className="mt-4">
          <ReminderList
            items={data?.reminders ?? []}
            now={now}
            label={REMINDERS.todoSection}
            link={
              <Link
                to="/calendar"
                className="text-sm no-underline hover:underline"
                data-reminders-calendar=""
              >
                {REMINDERS.openCalendar}
              </Link>
            }
          />
        </div>
      )}

      {view === 'open' && (data?.dialogs?.length ?? 0) > 0 && (
        <div className="mt-4">
          <NativeDialogs dialogs={data?.dialogs ?? []} />
        </div>
      )}

      {view === 'open' && (data?.waiting?.length ?? 0) > 0 && (
        <div className="mt-4">
          <AnswersOnTheirWay items={data?.waiting ?? []} />
        </div>
      )}

      {view === 'open' && (data?.waitingGone?.length ?? 0) > 0 && (
        <div className="mt-4">
          <AnswersLeftBehind items={data?.waitingGone ?? []} />
        </div>
      )}

      {view === 'open' && items.length > 0 && (
        <div
          role="toolbar"
          aria-label="Selected items"
          className="sticky top-14 z-10 mt-4 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card/90 px-4 py-1.5 backdrop-blur sm:px-5"
        >
          <Checkbox
            checked={allChosen}
            onCheckedChange={(on) =>
              setSelected(on === true ? new Set(items.map((i) => i.record.id)) : new Set())
            }
            aria-label="Select every item shown"
          />
          <span className="text-muted-foreground text-sm" aria-live="polite">
            {chosen.length > 0 ? `${chosen.length} selected` : `${items.length} open`}
          </span>
          {chosen.length > 0 && (
            <span className="ml-auto flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={closeTodo.isPending}
                onClick={() =>
                  close(
                    chosen,
                    'done',
                    `${chosen.length} ${chosen.length === 1 ? 'item' : 'items'}`,
                  )
                }
              >
                <Check aria-hidden="true" />
                {MARK_DONE} ({chosen.length})
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={closeTodo.isPending}
                onClick={() =>
                  close(
                    chosen,
                    'dropped',
                    `${chosen.length} ${chosen.length === 1 ? 'item' : 'items'}`,
                  )
                }
              >
                <X aria-hidden="true" />
                {DROP} ({chosen.length})
              </Button>
            </span>
          )}
        </div>
      )}

      {!data ? (
        <div
          role="status"
          aria-label="Loading the list"
          className="mt-6 grid gap-px overflow-hidden rounded-2xl"
        >
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-none" />
          ))}
        </div>
      ) : items.length === 0 && showChecks ? null : items.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title={view === 'open' ? 'Nothing waits on you' : 'Nothing closed recently'}
        >
          <p>
            {view === 'open'
              ? 'When a session asks you to post a comment, send a message or do something by hand, it shows here with the text to use.'
              : 'Items you or a session closed, and those that expired, stay here until they go for good.'}
          </p>
        </EmptyState>
      ) : (
        <div className="mt-3 grid gap-6" data-page-list="" {...TODO_KEYS}>
          <SkipTarget />
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label ?? TODO_PAGE} className="grid gap-2">
              {group.label && (
                <h2 className="px-1 font-semibold text-muted-foreground text-sm">
                  {group.label}{' '}
                  <span className="font-normal tabular-nums">{group.items.length}</span>
                </h2>
              )}
              <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
                {group.items.map((item) => (
                  <TodoRow
                    key={item.record.id}
                    item={item}
                    view={view}
                    now={now}
                    selected={selected.has(item.record.id)}
                    onSelect={(on) => toggle(item.record.id, on)}
                    onClose={onClose}
                    onReopen={onReopen}
                    busy={busy === item.record.id}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </PageFrame>
  );
}
