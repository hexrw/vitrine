import type {
  HostedSession,
  SessionCard,
  SystemAsk,
  TodoImprovements,
  TodoItem,
  TodoView,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  BellPlus,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  Lightbulb,
  ListChecks,
  MessageCircleQuestion,
  MessageSquareReply,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery, settingsQuery, todoQuery } from '@/api/queries';
import { useCloseOlder } from '@/api/todo';
import { EmptyLine } from '@/components/empty-state';
import { FilterMenu } from '@/components/filter-menu';
import { oneTabStop } from '@/components/one-tab-stop';
import { PageFrame, PageTitle } from '@/components/page-frame';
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { WaitingAnswers } from '@/features/answers/waiting-answers';
import { toastFailure } from '@/features/errors/toast-failure';
import { useWaiting } from '@/features/panel/use-waiting';
import { Chips } from '@/features/session/insights/parts';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { answersOnTheirWay, waitingBySession } from '@/lib/answers';
import { ago } from '@/lib/format';
import { TODO_PAGE, WAITING_FOR_CHECK } from '@/lib/glossary';
import { HOME } from '@/lib/glossary-home';
import { PANEL } from '@/lib/glossary-panel';
import { REMINDERS } from '@/lib/glossary-reminders';
import { SYSTEM_ASKS } from '@/lib/glossary-system';
import {
  ANSWER,
  DROP,
  IMPROVE_TODO,
  MARK_DONE,
  NOTHING_TO_ANSWER,
  OPEN_CHECKS,
  REOPEN,
  SHOW_MORE_CLOSED,
  TODO_EMPTY,
  TODO_FILTER,
  TODO_FIRST,
  TODO_VIEW,
} from '@/lib/glossary-todo';
import { hostedTitle, screenAsk } from '@/lib/hosted';
import { displayTitle } from '@/lib/names';
import { checkStateWords } from '@/lib/owners-word';
import { type Ask, asksNow } from '@/lib/panel';
import { systemDialog } from '@/lib/system-asks';
import {
  CLOSED_STEP,
  defaultGroup,
  FILTER_LABEL,
  filterCounts,
  filterTodo,
  GROUP_BY_LABEL,
  groupTodo,
  keepSelected,
  parseFilter,
  parseGroupBy,
  sessionsToCheck,
  settledText,
  TODO_GROUPS,
  type TodoGroupBy,
  unlistedAsks,
} from '@/lib/todo';
import { cn } from '@/lib/utils';
import { WaitingDialogBox } from '../answers/waiting-dialog';
import { openRemind } from '../reminders/remind-store';
import { ReminderList } from '../reminders/reminder-rows';
import { Source, TodoRow } from './todo-row';
import { focusNextTodo, type TodoRunner, useTodoChange, useTodoRun } from './todo-run';

const DAY = 86_400_000;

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
 * Verified block, where "Looks right" and "Not right" are. One line that opens, so a long list of
 * them does not push the items below the first screen.
 */
function WaitingForCheck({
  sessions,
  now,
  startOpen,
}: {
  sessions: readonly SessionCard[];
  now: number;
  /** Nothing else is listed: the checks are what there is to do. */
  startOpen: boolean;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? startOpen;
  return (
    <Collapsible open={open} onOpenChange={setChosen} asChild>
      <section aria-label={WAITING_FOR_CHECK} className="card overflow-hidden">
        <h2 className="text-muted-foreground type-section">
          <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 px-4 text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
            <span>{WAITING_FOR_CHECK}</span>{' '}
            <span className="font-normal tabular-nums">{sessions.length}</span>
            <ChevronDown
              aria-hidden="true"
              className={cn('ml-auto size-4 shrink-0 transition-transform', open && 'rotate-180')}
            />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent asChild>
          <ul className="divide-y border-t">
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
                        {s.checks ? checkStateWords(s.checks) : ''}
                      </Badge>
                      <span>{checkCounts(s)}</span>
                    </p>
                    <h3 className="break-words type-card-title leading-6">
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
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * Answers given here that wait for their session's next prompt (or are being sent), per session.
 * One stands as its row; more are one line that opens, so they do not push the items below the
 * first screen (`answersOnTheirWay`).
 */
function AnswersOnTheirWay({ items }: { items: readonly TodoItem[] }) {
  const [chosen, setChosen] = useState(false);
  const { groups, total, folds } = answersOnTheirWay(items);
  if (total === 0) return null;
  const rows = groups.map((group) => {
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
  });
  if (!folds) {
    return (
      <section aria-label={ANSWER.waitingShort(total)} className="grid gap-2">
        <h2 className="text-muted-foreground type-section">{ANSWER.waitingShort(total)}</h2>
        <ul className="card divide-y overflow-hidden">{rows}</ul>
      </section>
    );
  }
  return (
    <Collapsible open={chosen} onOpenChange={setChosen} asChild>
      <section
        aria-label={ANSWER.waitingShort(total)}
        data-answers-fold=""
        className="card overflow-hidden"
      >
        <h2 className="text-muted-foreground type-section">
          <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 px-4 text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
            <MessageSquareReply aria-hidden="true" className="size-4 shrink-0" />
            <span>{ANSWER.waitingFold(total)}</span>
            <ChevronDown
              aria-hidden="true"
              className={cn('ml-auto size-4 shrink-0 transition-transform', chosen && 'rotate-180')}
            />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent asChild>
          <ul className="divide-y border-t">{rows}</ul>
        </CollapsibleContent>
      </section>
    </Collapsible>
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
      <h2 className="text-muted-foreground type-section">{ANSWER.left(total)}</h2>
      <p className="text-muted-foreground text-xs">{ANSWER.leftNote}</p>
      <ul className="card divide-y overflow-hidden">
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

/**
 * Claude Code's own dialogs that sessions wait on now: a question dialog with its answer box
 * (answered in the session's terminal after a check of its screen), a permission prompt or
 * anything else with a way to the session. The needs-you panel shows the same ones, one at a time.
 * `screens`: the sessions that ask before Claude has started (the folder's trust, the login
 * shell), answered in their terminal: what they ask, and Open.
 */
function NativeDialogs({
  asks,
  screens,
}: {
  asks: readonly Ask[];
  screens: readonly HostedSession[];
}) {
  return (
    <section aria-label={ANSWER.dialogs} className="grid gap-2">
      <h2 className="text-muted-foreground type-section">
        {ANSWER.dialogs}{' '}
        <span className="font-normal tabular-nums">{asks.length + screens.length}</span>
      </h2>
      <ul className="card divide-y overflow-hidden">
        {asks.map(({ dialog: d }) => (
          <li
            key={d.session.id}
            data-native-dialog={d.session.id}
            className="grid gap-2 px-4 py-3.5 sm:px-5"
          >
            <p className="text-muted-foreground text-xs">
              <Source session={d.session} />
            </p>
            {/* A held request's card (the chat view's), else the dialog read from the screen. */}
            <WaitingDialogBox dialog={d} className="max-w-3xl" />
          </li>
        ))}
        {screens.map((s) => (
          <li
            key={s.id}
            data-screen-ask={s.id}
            className="flex min-w-0 items-center gap-3 px-4 py-3.5 sm:px-5"
          >
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="truncate text-muted-foreground text-xs">{hostedTitle(s)}</p>
              <p className="text-sm break-words">{screenAsk(s)}</p>
            </div>
            <Button asChild size="sm" variant="outline" className="pointer-coarse:h-11">
              <Link
                to="/sessions/{-$id}"
                params={{ id: s.id }}
                aria-label={HOME.actionOn(HOME.open, hostedTitle(s))}
                className="text-foreground no-underline"
              >
                {HOME.open}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What sessions ask the desktop app to open on this computer; the panel shows the same ones. */
function SystemAsks({ asks }: { asks: readonly SystemAsk[] }) {
  return (
    <section aria-label={SYSTEM_ASKS.section} className="grid gap-2">
      <h2 className="text-muted-foreground type-section">
        {SYSTEM_ASKS.section} <span className="font-normal tabular-nums">{asks.length}</span>
      </h2>
      <ul className="card divide-y overflow-hidden">
        {asks.map((ask) => (
          <li key={ask.id} className="grid gap-2 px-4 py-3.5 sm:px-5">
            <p className="text-muted-foreground text-xs">
              <Source session={systemDialog(ask).session} />
            </p>
            <SystemAskCard ask={ask} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One entry per reviewer batch with changes waiting for the owner; it goes once every change is
 * decided. Each opens the batch on the Improvements page (docs/improvements.md, "Deciding").
 */
function ImprovementsWaiting({
  entries,
  now,
}: {
  entries: readonly TodoImprovements[];
  now: number;
}) {
  return (
    <section aria-label={IMPROVE_TODO.section} className="grid gap-2">
      <h2 className="text-muted-foreground type-section">
        {IMPROVE_TODO.section} <span className="font-normal tabular-nums">{entries.length}</span>
      </h2>
      <ul className="card divide-y overflow-hidden">
        {entries.map((e) => (
          <li
            key={e.runId}
            data-todo-improvements={e.runId}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3.5 sm:px-5"
          >
            <Lightbulb aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-[1_1_16rem]">
              {IMPROVE_TODO.line(e.waiting, e.global)}
            </span>
            <span className="text-muted-foreground text-xs">
              {IMPROVE_TODO.started} {ago(e.at, now)}
            </span>
            <Button asChild variant="outline" size="sm">
              <Link to="/improvements" search={{ view: 'batches', batch: e.runId }}>
                {IMPROVE_TODO.open}
              </Link>
            </Button>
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

/**
 * A closed item: one line, its title and how it was settled, with Reopen at a desk (in its menu on
 * a phone); the line opens the whole item under it.
 */
function ClosedTodo({
  item,
  now,
  named,
  run,
  busy,
}: {
  item: TodoItem;
  now: number;
  named: boolean;
  run: TodoRunner;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { text, closedAt } = item.record;
  const settled = settledText(item.record);
  return (
    <TodoRow
      item={item}
      view="closed"
      now={now}
      named={named}
      run={run}
      busy={busy}
      open={open}
      line={
        <>
          <button
            type="button"
            aria-expanded={open}
            data-todo-closed=""
            onClick={() => setOpen(!open)}
            className="flex min-h-8 min-w-0 flex-1 items-center gap-3 rounded-lg text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring phone:min-h-11 phone:flex-col phone:items-start phone:justify-center phone:gap-0"
          >
            <span className="line-clamp-1 min-w-0 max-w-full flex-1 break-words phone:flex-none">
              {text}
            </span>
            {settled && closedAt !== null && (
              <span className="line-clamp-1 max-w-full shrink-0 text-muted-foreground text-xs">
                {settled.label} {ago(closedAt, now)}
              </span>
            )}
          </button>
          {!open && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="phone:hidden"
              onClick={() => run(item, 'reopen')}
            >
              <RotateCcw aria-hidden="true" />
              {REOPEN}
            </Button>
          )}
        </>
      }
    />
  );
}

/** The items are one Tab stop: ↑ ↓ move between them, Tab walks the one in focus, then out. */
const TODO_KEYS = oneTabStop({
  // A session's heading, a link to it, is on the arrows' way; Tab enters the list at an item.
  items: '[data-todo], [data-todo-session]',
  current: '[data-todo]',
  keepTab: '[data-todo], [data-todo-session]',
});

/**
 * What every session needs the owner to do outside the chat (post a comment, send a message,
 * do something by hand), and the questions they asked: newest change first, under the session that
 * asks (or in one list, or by project or ticket), filtered by kind. Each item's draft copies in one click; marking it done here is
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
  const groupBy = parseGroupBy(search.group, view);
  const { data } = useQuery(todoQuery(view));
  const expiryDays = useQuery(settingsQuery).data?.settings.todoExpiryDays ?? data?.expiryDays;
  // Sessions reported done that wait for the owner's look, newest first, from the board's cards.
  const toCheck =
    useQuery({
      ...boardQuery,
      select: (board) => sessionsToCheck(board.sessions),
    }).data ?? [];
  // What the needs-you panel counts too (lib/panel.ts).
  const waiting = useWaiting(view === 'open');
  const asks = view === 'open' && data ? asksNow(waiting.from) : [];
  const dialogs = asks.filter((a) => !a.system);
  const system = asks.flatMap((a) => a.system ?? []);
  const hosted = useQuery({ ...hostedSessionsQuery, enabled: view === 'open' }).data?.sessions;
  const screens =
    view === 'open' && data
      ? unlistedAsks(
          hosted ?? [],
          dialogs.map((a) => a.dialog),
        )
      : [];
  const asking = asks.length + screens.length;
  const showChecks = view === 'open' && filter === 'all' && toCheck.length > 0;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const all = data?.items ?? [];
  // The closed list comes twenty lines at a time.
  const [limit, setLimit] = useState(CLOSED_STEP);
  const kept = filterTodo(all, filter);
  const items = view === 'closed' ? kept.slice(0, limit) : kept;
  const left = kept.length - items.length;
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
        const to: TodoView = next.view === 'closed' ? 'closed' : 'open';
        return {
          view: to === 'closed' ? to : undefined,
          kind: next.kind === 'all' ? undefined : next.kind,
          group: next.group === defaultGroup(to) ? undefined : next.group,
        };
      },
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  // Rows left the list: the next one takes the focus (the one before when they were last).
  const change = useTodoChange((gone) =>
    focusNextTodo(
      items.map((i) => i.record.id),
      gone,
    ),
  );
  const run = useTodoRun(change);
  const { close, busy } = change;
  const toggle = (id: string, on: boolean) =>
    setSelected((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allChosen = items.length > 0 && chosen.length === items.length;
  // Nothing listed, and nothing closed either: how the page fills is said, not yet how it empties.
  const nothing =
    view === 'open' &&
    data !== undefined &&
    all.length === 0 &&
    asking === 0 &&
    toCheck.length === 0 &&
    [data.waiting, data.waitingGone, data.reminders, data.improvements].every((l) => !l?.length);
  const closed = useQuery({ ...todoQuery('closed'), enabled: nothing }).data;
  const first = nothing && closed?.items.length === 0;
  // The panel shows what Claude Code asks, one at a time (asksNow).
  const noneToAnswer = data !== undefined && asks.length === 0;
  const expires = !first && (
    <>
      {expiryDays
        ? `An open item nobody changes for ${expiryDays} days expires.`
        : 'An open item nobody changes for a while expires.'}{' '}
      <Link to="/settings" search={{ group: 'retention' }} className="no-underline hover:underline">
        Change how long
      </Link>
    </>
  );

  return (
    <PageFrame
      crumb={TODO_PAGE}
      underBoard={false}
      actions={
        // On a phone the two show their icons only, so the header fits 390 px beside Close older.
        <div className="flex items-center gap-1.5">
          {view === 'open' && (
            <Button
              size="sm"
              variant="outline"
              className="aria-disabled:opacity-50 phone:hidden"
              asChild
            >
              <Link
                to="/panel"
                aria-disabled={noneToAnswer || undefined}
                title={noneToAnswer ? NOTHING_TO_ANSWER : undefined}
                onClick={(event) => {
                  if (noneToAnswer) event.preventDefault();
                }}
              >
                <MessageCircleQuestion aria-hidden="true" className="sm:hidden" />
                <span className="max-sm:sr-only">{PANEL.from}</span>
              </Link>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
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
        <span className="max-sm:hidden">{expires}</span>
      </p>

      {/* One row: open or closed, and the rest behind Filters, so the items come first. */}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Chips
          label={TODO_FILTER.view}
          value={view}
          options={(['open', 'closed'] as const).map((v) => ({ value: v, label: TODO_VIEW[v] }))}
          onChange={(next) => set({ view: next })}
        />
        <FilterMenu
          groups={[
            {
              label: TODO_FILTER.kind,
              value: filter,
              none: 'all',
              options: filterCounts(all).map((f) => ({
                value: f.filter,
                label: FILTER_LABEL[f.filter],
                count: f.count,
              })),
              onChange: (kind) => set({ kind }),
            },
            {
              label: TODO_FILTER.group,
              value: groupBy,
              none: defaultGroup(view),
              options: TODO_GROUPS.map((g) => ({
                value: g,
                label: GROUP_BY_LABEL[g],
              })),
              onChange: (group) => set({ group: parseGroupBy(group, view) }),
            },
          ]}
        />
      </div>

      {/* First: each of these sessions stands still until its dialog is answered. */}
      {dialogs.length + screens.length > 0 && (
        <div className="mt-4">
          <NativeDialogs asks={dialogs} screens={screens} />
        </div>
      )}

      {system.length > 0 && (
        <div className="mt-4">
          <SystemAsks asks={system} />
        </div>
      )}

      {showChecks && (
        <div className="mt-4">
          <WaitingForCheck
            sessions={toCheck}
            now={now}
            startOpen={data !== undefined && items.length === 0}
          />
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

      {view === 'open' && (data?.improvements?.length ?? 0) > 0 && (
        <div className="mt-4">
          <ImprovementsWaiting entries={data?.improvements ?? []} now={now} />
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
                disabled={change.pending}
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
                disabled={change.pending}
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
      ) : items.length === 0 && (showChecks || asking > 0) ? null : items.length === 0 ? (
        <EmptyLine icon={ListChecks} className="mt-6">
          {first ? TODO_FIRST : TODO_EMPTY[view]}
        </EmptyLine>
      ) : (
        <div
          className="mt-3 grid gap-6 phone:gap-3"
          data-page-list="[data-todo] :is(button, a[href])"
          {...TODO_KEYS}
        >
          <SkipTarget />
          {groups.map((group) => (
            <section
              key={group.key}
              aria-label={group.label ?? TODO_PAGE}
              className="grid gap-2 phone:gap-0.5"
            >
              {group.session ? (
                // On a phone one 24 px line, so the first item stands higher. Its link stays 44 px
                // tall for a finger: it reaches past the line, into the gaps around it, above the
                // card's edge (z-1).
                <h2
                  data-todo-session={group.session.id}
                  className="flex min-w-0 items-center gap-2 type-section phone:relative phone:z-1 phone:h-6"
                >
                  <Source session={group.session} inMenu />
                  {group.items.length > 1 && (
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {group.items.length}
                    </span>
                  )}
                </h2>
              ) : (
                group.label && (
                  <h2 className="text-muted-foreground type-section">
                    {group.label}{' '}
                    <span className="font-normal tabular-nums">{group.items.length}</span>
                  </h2>
                )
              )}
              <ul className="card divide-y overflow-hidden">
                {group.items.map((item) =>
                  view === 'closed' ? (
                    <ClosedTodo
                      key={item.record.id}
                      item={item}
                      now={now}
                      named={!group.session}
                      run={run}
                      busy={busy === item.record.id}
                    />
                  ) : (
                    <TodoRow
                      key={item.record.id}
                      item={item}
                      view={view}
                      now={now}
                      named={!group.session}
                      selected={selected.has(item.record.id)}
                      onSelect={(on) => toggle(item.record.id, on)}
                      run={run}
                      busy={busy === item.record.id}
                    />
                  ),
                )}
              </ul>
            </section>
          ))}
        </div>
      )}
      {/* After the list, not in it: the list is one Tab stop. */}
      {left > 0 && (
        <Button variant="outline" className="mt-3" onClick={() => setLimit(limit + CLOSED_STEP)}>
          {SHOW_MORE_CLOSED(Math.min(left, CLOSED_STEP))}
        </Button>
      )}
      {/* At a phone's width it stands here, so that the first item is in the first screen. */}
      {expires && <p className="mt-4 text-muted-foreground sm:hidden">{expires}</p>}
    </PageFrame>
  );
}
