import type { SessionCard, TodoItem, TodoView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { ArrowUp } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery, todoQuery } from '@/api/queries';
import { AppHeader } from '@/components/app-header';
import { BarBack } from '@/components/bar-back';
import { EmptyLine } from '@/components/empty-state';
import { GROUP_ROWS, GROUP_SECTION, LIST_HEADING, rowTint } from '@/components/group-list';
import { ListDetail } from '@/components/list-detail';
import { MoreButton, useRowMenu } from '@/components/row-menu';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { draftOf } from '@/features/answers/answer-drafts';
import { wantChange } from '@/features/answers/change-wanted';
import { useAnswerQuestion } from '@/features/answers/use-answer-question';
import { type PageAction, useOfferActions } from '@/features/palette/page-actions';
import { useWaiting } from '@/features/panel/use-waiting';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMarks } from '@/hooks/use-marks';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { TODO_PAGE } from '@/lib/glossary';
import { HOME } from '@/lib/glossary-home';
import { REMINDERS } from '@/lib/glossary-reminders';
import {
  LATER,
  NEW_ABOVE,
  NEW_ABOVE_HINT,
  SHOW_MORE_CLOSED,
  TODO_ABOUT,
  TODO_EMPTY,
  TODO_FILTER,
  TODO_FIRST,
  TODO_PAGE_WORDS,
} from '@/lib/glossary-todo';
import { workingNow } from '@/lib/home';
import { displayTitle, titleText } from '@/lib/names';
import { asksNow } from '@/lib/panel';
import { keyHint } from '@/lib/row-menu';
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
  TODO_GROUPS,
  type TodoGroupBy,
  type TodoPlace,
  unlistedAsks,
} from '@/lib/todo';
import { defaultLines } from '@/lib/todo-default';
import { LATER_PICK, laterUntil } from '@/lib/todo-later';
import {
  countLines,
  currentLine,
  groupSections,
  lineText,
  openSections,
  searchLines,
  stepLine,
  type TodoLine,
  type TodoOpen,
  viewsShown,
} from '@/lib/todo-lines';
import { type TodoAction, todoMenu } from '@/lib/todo-menu';
import { arrangeTodo, type TodoOrder } from '@/lib/todo-order';
import { cn } from '@/lib/utils';
import { openRemind } from '../reminders/remind-store';
import { PickTime, useReminderActs } from '../reminders/reminder-rows';
import { CloseOlder } from './close-older';
import { DefaultsDialog } from './defaults-dialog';
import { BarActions, BarName, FindField, SelectionBar, Views } from './todo-bar';
import { TodoDetail } from './todo-detail';
import { type ListActs, TodoList } from './todo-list';
import { hasMenu, TodoLineMenu } from './todo-menu-box';
import { useTodoChange, useTodoRun } from './todo-run';
import { onPutBack } from './undo';
import { detailShown, openMenuOf, useTodoKeys } from './use-todo-keys';

/** How many working sessions the empty page names. */
const WORKING_SHOWN = 8;

/**
 * Gives a line the focus and brings it into view: at once, so the next key acts on it, or with the
 * next frame when it is not drawn yet.
 */
function focusLine(key: string | null): void {
  if (key === null) return;
  const put = (): boolean => {
    const line = document.querySelector<HTMLElement>(`[data-todo-open="${CSS.escape(key)}"]`);
    line?.focus({ preventScroll: true });
    line?.scrollIntoView({ block: 'nearest' });
    return line !== null && document.activeElement === line;
  };
  if (!put()) requestAnimationFrame(put);
}

/** Whether the person works in the list now: a line or its detail has the focus. */
const inUse = (): boolean =>
  document.activeElement?.closest('[data-todo-line], [data-todo-detail]') != null;

/** Nothing waits: what the page holds, what works meanwhile, and the one thing to do from here. */
function NothingWaits({
  view,
  first,
  sessions,
}: {
  view: TodoPlace;
  /** Nothing was ever listed here, so nothing closed either. */
  first: boolean;
  sessions: readonly SessionCard[];
}) {
  const working = view === 'open' ? workingNow(sessions).slice(0, WORKING_SHOWN) : [];
  const marks = useMarks();
  return (
    <div className="grid max-w-(--page-reading) content-start gap-3 p-6 phone:p-4">
      <EmptyLine
        className="px-0"
        action={
          view === 'open' && (
            <Button size="sm" variant="outline" onClick={() => openRemind()}>
              {REMINDERS.remindMe}
            </Button>
          )
        }
      >
        {first ? TODO_FIRST : TODO_EMPTY[view]}
      </EmptyLine>
      {view === 'open' && !first && <p className="text-muted-foreground">{TODO_ABOUT}</p>}
      {working.length > 0 && (
        <section aria-label={HOME.workingNow} className={GROUP_SECTION}>
          <h2 className={LIST_HEADING}>{HOME.workingNow}</h2>
          <ul className={GROUP_ROWS}>
            {working.map((s) => {
              const mark = marks.session(s.id, displayTitle(s).name);
              return (
                <li key={s.id}>
                  <Link
                    to="/s/$id"
                    params={{ id: s.id }}
                    style={rowTint(mark)}
                    className={cn(cardLink(false), 'tinted-row')}
                  >
                    <CardFace mark={mark} state={<StateShape shape="working" />} age={s.project}>
                      {titleText(s)}
                    </CardFace>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * What waits on the owner, across sessions: a list at the left, the current line's detail with its
 * answer box and buttons at the right (docs/web.md, "To do, the frame"). What Claude Code asks and
 * reminders come first, then the items under the session that asks, the most urgent first
 * (lib/todo-order.ts). Everything is done by keys as well (use-todo-keys.ts). The closed view holds
 * what was done, dropped or expired until it goes for good.
 */
export function TodoPage() {
  useDocumentTitle(TODO_PAGE);
  const now = useNow();
  const phone = usePhoneLayout();
  const router = useRouter();
  const search = useSearch({ from: '/todo' });
  const navigate = useNavigate({ from: '/todo' });
  const place: TodoPlace = search.view ?? 'open';
  // What was put off is open too, and comes with the open list.
  const view: TodoView = place === 'closed' ? 'closed' : 'open';
  const open = place === 'open';
  const filter = parseFilter(search.kind);
  const groupBy = parseGroupBy(search.group, place);
  const { data } = useQuery(todoQuery(view));
  const board = useQuery(boardQuery).data;
  const sessions = board?.sessions ?? [];
  // What the needs-you panel counts too (lib/panel.ts).
  const waiting = useWaiting(open);
  const hosted = useQuery({ ...hostedSessionsQuery, enabled: open }).data?.sessions;
  // Asked once, for whether the views show: closing here makes it hold something.
  const closed = useQuery({
    ...todoQuery('closed'),
    enabled: (query) => view === 'closed' || query.state.data === undefined,
  }).data;
  const [closedHere, setClosedHere] = useState(false);

  // ---------------------------------------------------------------- what is listed
  // Known in the closed view too, from the list read last.
  const away = useQuery({ ...todoQuery('open'), enabled: view === 'open' }).data?.later ?? [];
  const all = place === 'later' ? away : (data?.items ?? []);
  const kept = filterTodo(all, filter);
  // The closed list comes twenty lines at a time.
  const [limit, setLimit] = useState(CLOSED_STEP);
  const [query, setQuery] = useState<string | null>(null);
  const asks = open && data ? asksNow(waiting.from) : [];
  const dialogs = asks.filter((a) => !a.system);
  const screens =
    open && data
      ? unlistedAsks(
          hosted ?? [],
          dialogs.map((a) => a.dialog),
        )
      : [];
  const [current, setCurrent] = useState<string | null>(search.item ?? null);
  // The order as it was last made; it holds while the person works in the list.
  const orderKey = `${filter} ${groupBy}`;
  const order = useRef<{ key: string; kept: TodoOrder } | null>(null);
  const arranged = open
    ? arrangeTodo({
        items: kept,
        by: groupBy,
        now,
        kept: order.current?.key === orderKey ? order.current.kept : null,
        held: inUse() || kept.some((i) => draftOf(i.record.id) !== undefined),
        current,
      })
    : null;
  useEffect(() => {
    if (arranged && data) order.current = { key: orderKey, kept: arranged.kept };
  });
  const rest: Omit<TodoOpen, 'groups'> = {
    asks: dialogs,
    screens,
    blockers: data?.blockers ?? [],
    system: asks.flatMap((a) => a.system ?? []),
    automation: data?.automation ?? [],
    reminders: data?.reminders ?? [],
    checks: open ? sessionsToCheck(sessions) : [],
    improvements: data?.improvements ?? [],
    waiting: data?.waiting ?? [],
    waitingGone: data?.waitingGone ?? [],
  };
  const everything = openSections({ ...rest, groups: groupTodo(all, 'none') }, now);
  // A kind keeps its items, and what a session is stopped at.
  const whole =
    filter === 'all'
      ? rest
      : {
          ...rest,
          automation: [],
          reminders: [],
          checks: [],
          improvements: [],
          waiting: [],
          waitingGone: [],
        };
  const listed = arranged
    ? openSections({ ...whole, groups: arranged.groups }, now)
    : groupSections(
        groupTodo(query || place === 'later' ? kept : kept.slice(0, limit), groupBy),
        null,
      );
  const sections = searchLines(listed, query ?? '');
  const left = place !== 'closed' || query ? 0 : kept.length - limit;
  const lines = sections.flatMap((s) => s.lines);
  const ids = lines.map((l) => l.key);
  const items = lines.filter((l): l is TodoLine & { kind: 'item' } => l.kind === 'item');

  // ---------------------------------------------------------------- the current line
  const before = useRef<readonly string[]>([]);
  const at = data ? currentLine(before.current, ids, current) : current;
  const known = !open || waiting.failed || (waiting.loaded && board !== undefined);
  const line = lines.find((l) => l.key === at) ?? null;
  // On a phone the detail is a page of its own, the address says which.
  const page = phone && search.item !== undefined && (line !== null || !data);
  /** The focus was in the list or the detail last: a line that leaves hands it on. */
  const used = useRef(false);
  const go = (item: string | undefined, replace: boolean) =>
    void navigate({
      search: (prev) => ({ ...prev, item }),
      replace,
      resetScroll: false,
      viewTransition: false,
    });
  useEffect(() => {
    if (search.item !== undefined) setCurrent(search.item);
  }, [search.item]);
  useEffect(() => {
    if (!data) return;
    before.current = ids;
    // Until all that waits is known the first line is current, whichever it is.
    if (at === current || (current === null && !known)) return;
    setCurrent(at);
    if (search.item !== undefined && !ids.includes(search.item)) go(at ?? undefined, true);
    if (!used.current || document.activeElement !== document.body) return;
    if (page) detailShown()?.focus();
    else focusLine(at);
  });
  // Back from a detail's page: to the line it was opened from.
  const wasPage = useRef(page);
  useEffect(() => {
    if (wasPage.current && !page) focusLine(at);
    wasPage.current = page;
  }, [page, at]);
  const pushed = useRef(false);
  const back = () => {
    if (pushed.current) router.history.back();
    else go(undefined, true);
    pushed.current = false;
  };
  const pick = (key: string) => {
    setCurrent(key);
    if (!phone) return;
    pushed.current = true;
    go(key, false);
  };
  // The requests met here keep what is written in their card while another line shows.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (line?.kind === 'dialog') seen.current.add(line.key);
  });

  // ---------------------------------------------------------------- what can be done
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const chosen = keepSelected(
    selected,
    items.map((l) => l.item),
  );
  // A selection drops what left the list (closed here or by a session) and resets with the view.
  useEffect(() => {
    if (chosen.length !== selected.size) setSelected(new Set(chosen));
  });
  const select = (key: string, on: boolean) =>
    setSelected((old) => {
      const next = new Set(old);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const [history, setHistory] = useState<string | null>(null);
  // Undo: the first of them is current again.
  const wasPutBack = (ids: readonly string[]) => {
    setCurrent(ids[0] ?? null);
    if (!page) focusLine(ids[0] ?? null);
  };
  const change = useTodoChange(() => setClosedHere(true), wasPutBack);
  const heard = useRef(wasPutBack);
  useEffect(() => {
    heard.current = wasPutBack;
  });
  useEffect(() => onPutBack((ids) => heard.current(ids)), []);
  const run = useTodoRun(change);
  const reminders = useReminderActs();
  const menu = useRowMenu<TodoLine>((a, b) => a.key === b.key);
  /** The items a time is being picked for. */
  const [putting, setPutting] = useState<readonly TodoItem[] | null>(null);
  const act = (on: TodoLine & { kind: 'item' }, id: TodoAction, arg?: string) => {
    if (id === 'select') select(on.key, !selected.has(on.key));
    else if (id === 'history') {
      setHistory(history === on.key ? null : on.key);
      if (on.key !== at) pick(on.key);
    } else if (id === 'change') {
      wantChange(on.item.record.id);
      if (on.key !== at) pick(on.key);
    } else if (id === 'later' && arg === LATER_PICK) setPutting([on.item]);
    else run(on.item, id, arg);
  };
  const chosenItems = () => items.flatMap((l) => (chosen.includes(l.key) ? [l.item] : []));
  const laterMany = (arg: string) => {
    const until = laterUntil(arg, Date.now());
    if (until !== null) change.later(chosenItems(), until);
    else setPutting(chosenItems());
  };
  const closeMany = (state: 'done' | 'dropped') => {
    if (chosen.length === 0 || change.pending) return chosen.length > 0;
    change.close(chosenItems(), state);
    return true;
  };
  const { goWithDefaults } = useAnswerQuestion();
  const defaults = defaultLines(chosenItems());
  /** The list of them shows, before the press that agrees. */
  const [agreeing, setAgreeing] = useState(false);
  const [older, setOlder] = useState(false);

  const set = (patch: { view?: TodoPlace; kind?: string; group?: TodoGroupBy }) =>
    void navigate({
      search: (prev) => {
        const next = { ...prev, ...patch };
        const to: TodoPlace = next.view ?? 'open';
        return {
          view: to === 'open' ? undefined : to,
          kind: next.kind === 'all' ? undefined : next.kind,
          group: next.group === defaultGroup(to) ? undefined : next.group,
        };
      },
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
  const views = [
    { value: 'open' as const },
    { value: 'later' as const, count: away.length },
    { value: 'closed' as const },
  ];
  const tabs = viewsShown(place, [away.length, closedHere ? 1 : closed?.items.length]);

  // ---------------------------------------------------------------- by keys
  const field = useRef<HTMLInputElement>(null);
  const find = () => {
    if (query === null) setQuery('');
    else field.current?.select();
  };
  useTodoKeys({
    step: (by) => {
      const next = stepLine(ids, at, by);
      setCurrent(next);
      focusLine(next);
    },
    many: closeMany,
    defaults: () => {
      if (defaults.length > 0) setAgreeing(true);
      return chosen.length > 0;
    },
    select: () => {
      if (view === 'closed' || line?.kind !== 'item') return false;
      select(line.key, !selected.has(line.key));
    },
    view: () => {
      const next = views[(views.findIndex((v) => v.value === place) + 1) % views.length];
      if (tabs && next) set({ view: next.value });
    },
    find,
    filters: () => openMenuOf('[data-todo-filters] button'),
    menu: () => {
      if (!line || !hasMenu(line)) return false;
      const row = document.querySelector<HTMLElement>(`[data-todo-open="${CSS.escape(line.key)}"]`);
      menu.openAt(line, row, 'row');
    },
    leave: () => {
      if (document.activeElement?.closest('[data-todo-detail]')) {
        if (page) return false;
        focusLine(at);
      } else if (query !== null) setQuery(null);
      else if (selected.size > 0) setSelected(new Set());
      else return false;
      return true;
    },
  });
  const closeOlder = open && all.length > 0;
  const offered = line?.kind === 'item' ? line : null;
  const offers: PageAction[] = [
    ...(offered
      ? todoMenu(offered.item, {
          view,
          selected: selected.has(offered.key),
          history: history === offered.key,
          busy: change.busy === offered.key,
          pick: true,
        }).flatMap((entry) =>
          (entry.sub ?? [entry]).map((one) => ({
            id: `todo-${one.id}${one.arg ?? ''}`,
            label: one === entry ? entry.label : `${entry.label}, ${one.label}`,
            hint: one === entry ? keyHint(entry) : null,
            disabled: entry.disabled ?? null,
            checked: entry.checked,
            run: () => act(offered, one.id, one.arg),
          })),
        )
      : []),
    ...(closeOlder
      ? [
          {
            id: 'todo-older',
            label: TODO_PAGE_WORDS.closeOlder,
            hint: null,
            disabled: null,
            run: () => setOlder(true),
          },
        ]
      : []),
  ];
  useOfferActions(
    offers.length > 0 ? { title: offered ? lineText(offered) : TODO_PAGE, actions: offers } : null,
  );

  // ---------------------------------------------------------------- drawn
  const acts: ListActs = { pick, look: setCurrent, select, item: act };
  const detailOf = (l: TodoLine, look: { inline?: boolean; hidden?: boolean } = {}) => (
    <TodoDetail
      key={l.key}
      line={l}
      named={!sections.some((s) => s.session !== undefined && s.lines.includes(l))}
      view={view}
      now={now}
      busy={change.busy === l.key}
      history={history === l.key}
      onHistory={() => setHistory(history === l.key ? null : l.key)}
      acts={{ item: act, reminders, menu }}
      {...look}
    />
  );
  // In the bar; over the list where the bar has no room for them, as on a phone.
  const viewsAt = (className: string) =>
    tabs && (
      <Views
        view={place}
        views={views}
        onChange={(next) => set({ view: next })}
        className={className}
      />
    );
  const over = viewsAt('hidden h-9 px-2 @max-[36rem]/pane:flex phone:h-12');
  const listOf = (inline: boolean): ReactNode => (
    <div className="bg-(--group-ground) flex min-h-0 min-w-0 flex-1 flex-col">
      {over}
      {query !== null && (
        <FindField
          value={query}
          field={field}
          onChange={setQuery}
          onDone={() => focusLine(ids[0] ?? null)}
          onLeave={() => {
            setQuery(null);
            focusLine(at);
          }}
        />
      )}
      {chosen.length > 0 && (
        <SelectionBar
          chosen={chosen.length}
          all={items.length}
          pending={change.pending}
          onAll={(on) => setSelected(new Set(on ? items.map((l) => l.key) : []))}
          onClose={closeMany}
          onLater={laterMany}
          onBack={place === 'later' ? () => change.back(chosenItems()) : null}
          defaults={defaults.length}
          onDefaults={() => setAgreeing(true)}
          onClear={() => setSelected(new Set())}
        />
      )}
      {(arranged?.above ?? 0) > 0 && (
        <Button
          variant="ghost"
          size="sm"
          data-new-above=""
          title={NEW_ABOVE_HINT}
          className="mx-1 mt-1 shrink-0 justify-start text-link"
          onClick={() => {
            // Sorted again, from its top.
            order.current = null;
            setCurrent(null);
          }}
        >
          <ArrowUp aria-hidden="true" />
          {NEW_ABOVE(arranged?.above ?? 0)}
        </Button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {lines.length > 0 ? (
          <TodoList
            sections={sections}
            look={{
              view,
              now,
              current: at,
              selected,
              busy: change.busy,
              menu,
              acts,
              under: inline && line ? detailOf(line, { inline: true }) : null,
            }}
          >
            {left > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3 ml-(--group-heading-pad)"
                onClick={() => setLimit(limit + CLOSED_STEP)}
              >
                {SHOW_MORE_CLOSED(Math.min(left, CLOSED_STEP))}
              </Button>
            )}
          </TodoList>
        ) : (
          <EmptyLine bare role="status">
            {TODO_FILTER.none}
          </EmptyLine>
        )}
      </div>
    </div>
  );
  const none = data !== undefined && (open ? everything.length === 0 : all.length === 0);
  const count = data && open ? countLines(everything) : undefined;
  const groups = [
    {
      label: TODO_FILTER.kind,
      value: filter,
      none: 'all',
      options: filterCounts(all).map((f) => ({
        value: f.filter,
        label: FILTER_LABEL[f.filter],
        count: f.count,
      })),
      onChange: (kind: string) => set({ kind }),
    },
    {
      label: TODO_FILTER.group,
      value: groupBy,
      none: defaultGroup(place),
      options: TODO_GROUPS.map((g) => ({ value: g, label: GROUP_BY_LABEL[g] })),
      onChange: (group: string) => set({ group: parseGroupBy(group, place) }),
    },
  ];

  return (
    // On a phone the bar at the bottom takes its part of the height (--phone-bar, app.css).
    <div className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]">
      {page ? (
        <AppHeader
          actions={
            line &&
            hasMenu(line) && (
              <MoreButton
                name={lineText(line)}
                expanded={menu.isOpenFor(line)}
                onOpen={(button) => menu.openAt(line, button, 'button')}
                className="size-11"
              />
            )
          }
        >
          <BarBack name={TODO_PAGE} onBack={back} />
          <BarName count={undefined} under />
          <span className="fact">
            {ids.indexOf(at ?? '') + 1} / {ids.length}
          </span>
        </AppHeader>
      ) : (
        <AppHeader
          actions={
            <BarActions
              place={place}
              groups={groups}
              noneToAnswer={open && data !== undefined && asks.length + screens.length === 0}
              noneOpen={!closeOlder}
              onFind={find}
              onCloseOlder={() => setOlder(true)}
            />
          }
        >
          <BarName count={count} />
          {viewsAt('ml-1 flex @max-[36rem]/pane:hidden')}
        </AppHeader>
      )}
      <div
        id="main"
        tabIndex={-1}
        className="@container/pane flex min-h-0 flex-1 outline-none"
        onFocusCapture={() => {
          used.current = true;
        }}
        onBlurCapture={(event) => {
          const to = event.relatedTarget;
          if (to instanceof Node && !event.currentTarget.contains(to)) used.current = false;
        }}
      >
        {!data ? (
          <div
            role="status"
            aria-label="Loading the list"
            className="bg-(--group-ground) grid flex-1 content-start gap-(--session-gap) p-2 phone:px-3"
          >
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-(--group-two-h) rounded-(--list-radius)" />
            ))}
          </div>
        ) : none ? (
          <div className="bg-(--group-ground) flex min-w-0 flex-1 flex-col overflow-y-auto">
            {over}
            <NothingWaits
              view={place}
              first={open && !closedHere && closed?.items.length === 0}
              sessions={sessions}
            />
          </div>
        ) : (
          <ListDetail
            list={listOf}
            detail={
              // The requests met stay as they are behind the line that shows.
              lines
                .filter((l) => l.key === at || (l.kind === 'dialog' && seen.current.has(l.key)))
                .map((l) => detailOf(l, { hidden: l.key !== at }))
            }
            open={page}
            keep="vitrine.todo.listWidth"
            under
          />
        )}
      </div>
      <TodoLineMenu
        menu={menu}
        view={view}
        selected={selected}
        history={history}
        busy={change.busy}
        onItem={act}
        reminders={reminders}
      />
      {reminders.dialog}
      {agreeing && defaults.length > 0 && (
        <DefaultsDialog
          lines={defaults}
          onGo={() => void goWithDefaults(defaults)}
          onClose={() => setAgreeing(false)}
        />
      )}
      {putting && (
        <PickTime
          title={LATER.pickTitle}
          save={LATER.pickSave}
          onPick={(until) => {
            change.later(putting, until);
            setPutting(null);
          }}
          onClose={() => setPutting(null)}
        />
      )}
      {older && (
        <CloseOlder
          items={all}
          now={now}
          onDrop={(days) => change.closeOlder(days, all)}
          onClose={() => setOlder(false)}
        />
      )}
    </div>
  );
}
