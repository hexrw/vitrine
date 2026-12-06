// The Sessions page (`/sessions`): the Claude Code sessions Vitrine runs itself on the left,
// grouped, filtered and ordered as the owner chose (remembered in this browser, under the keys it
// had as the Terminals page), the chosen one's terminal filling the rest. The split between them
// drags (or moves with the arrow keys), its width remembered; a double click puts it back. On a
// phone, one at a time: the list, then the terminal. Only the terminal on screen holds a
// connection.
import type { HostedSession } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowDownToLine,
  ChevronLeft,
  Ellipsis,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  Plus,
  ServerOff,
  Square,
  SquareTerminal,
  Trash2,
} from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { toast } from 'sonner';
import { ApiError } from '@/api/client';
import {
  hostedSessionsQuery,
  patchList,
  useHostedAction,
  useRemoveHosted,
  useRenameHosted,
  useReorderHosted,
} from '@/api/hosted';
import { AppHeader, ConnectionBanner } from '@/components/app-header';
import { EmptyState, Phrase } from '@/components/empty-state';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle, usePageWaiting } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { readStored, useStored, writeStored } from '@/hooks/use-stored';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, hostedTitle, needsYouCount, shortPath } from '@/lib/hosted';
import type { NewSessionSeed } from '@/lib/new-session';
import { takeFocus } from '@/lib/return-focus';
import {
  filterSessions,
  groupKeyOf,
  groupSessions,
  hasFilters,
  type TerminalView as ListView,
  NO_FILTERS,
  nextNeedingYou,
  parseView,
  type QuickFilter,
  sortSessions,
  stateOf,
  stepFrom,
  viewWord,
  visibleIds,
} from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { Keys, onMac } from '../shortcuts/keys-view';
import { HerdrDialog } from './herdr-dialog';
import { ListControls } from './list-controls';
import { NewSessionDialog } from './new-session-dialog';
import { RenameField } from './rename-field';
import { rowLink, SessionList, type SessionListActions } from './session-list';
import { StateMark } from './state-mark';
import { TerminalView, type TerminalViewHandle } from './terminal-view';
import { TOUCH_ITEM } from './touch';
import { useSeen } from './use-seen';

/** Where the list and the terminal sit side by side (Tailwind's md). */
const WIDE = '(min-width: 48rem)';

/** Whether the page is wide enough for the list and the terminal side by side, as it changes. */
function useWide(): boolean {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

/** The list's width the owner dragged it to, in px (this browser). */
const LIST_WIDTH_KEY = 'vitrine.sessions.listWidth';
const LIST_MIN = 280;

/** The list's own width for this window: a quarter of it, from 288 to 416 px. */
const listDefault = () => Math.round(Math.min(416, Math.max(288, window.innerWidth / 4)));

function storedListWidth(): number | null {
  const n = Number(readStored(LIST_WIDTH_KEY));
  return Number.isFinite(n) && n >= LIST_MIN && n <= 4000 ? Math.round(n) : null;
}

/** What the list says when the filters let nothing through: one notice, one way back. */
function noneShown(filters: ListView['filters']): { text: string; quickOnly: QuickFilter | null } {
  const quickOnly =
    filters.quick !== 'all' && !hasFilters({ ...filters, quick: 'all' }) ? filters.quick : null;
  return { text: quickOnly ? TERMINAL.quickEmpty[quickOnly] : TERMINAL.noMatch, quickOnly };
}

export function TerminalsPage({
  id,
  openNew,
}: {
  id: string | null;
  /** Open the new session dialog with this (the address's ?new and what came with it). */
  openNew: NewSessionSeed | null;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const list = useQuery(hostedSessionsQuery);
  const sessions = list.data?.sessions ?? [];
  const daemon = list.data?.daemon ?? true;
  const known = id ? sessions.find((s) => s.id === id) : undefined;
  // The list follows every change; until it has the session, what its terminal said of it. What
  // the terminal hears goes into the list too: the daemon tells its viewers changes no event
  // reports, such as Claude Code's folder trust dialog showing.
  const [heard, setHeard] = useState<HostedSession | null>(null);
  const hear = (s: HostedSession) => {
    setHeard(s);
    patchList(client, s);
  };
  const current: HostedSession | undefined = known ?? (heard?.id === id ? heard : undefined);
  const [renaming, setRenaming] = useState<string | null>(null);
  // The title edited in the terminal's bar (by session id), whatever the list shows. Rename closes
  // the bar's menu itself, in the same render that draws the field, so the field has the focus
  // from the first key; the menu, as it goes, must not give the focus back to its button.
  const [barRenaming, setBarRenaming] = useState<string | null>(null);
  const [barMenu, setBarMenu] = useState(false);
  const keepFocus = useRef(false);

  // The new session dialog, open with what the place it was opened from knows (null: closed), and
  // what takes the focus back when it closes without a session: what opened it.
  const [newSeed, setNewSeed] = useState<NewSessionSeed | null>(openNew);
  const opener = useRef<HTMLElement | null>(null);
  const openNewSession = (seed: NewSessionSeed, from?: HTMLElement | null) => {
    const active = document.activeElement;
    opener.current =
      from ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    setNewSeed(seed);
  };
  const [herdrOpen, setHerdrOpen] = useState(false);
  const [removing, setRemoving] = useState<HostedSession | null>(null);
  const [full, setFull] = useState(false);
  const [focused, setFocused] = useState(false);
  const [focusOnAttach, setFocusOnAttach] = useState(true);
  const terminal = useRef<TerminalViewHandle>(null);
  const mac = onMac();

  useDocumentTitle(current ? `${hostedTitle(current)} – ${SESSIONS_PAGE}` : SESSIONS_PAGE);

  // The list as the owner set it up: filtered, ordered, grouped; folded groups stay folded.
  const [view, setView] = useStored('vitrine.terminals.view', parseView, viewWord);
  const query = useDeferredValue(view.filters.query);
  const filtered = filterSessions(sessions, { ...view.filters, query });
  const sorted = sortSessions(filtered, view.order);
  const groups = groupSessions(sorted, view.group, view.order, view.collapsed, TERMINAL.state);
  const shownIds = visibleIds(groups);
  const filtering = hasFilters(view.filters);
  const needs = needsYouCount(sessions);
  usePageWaiting(list.data ? needs : null);
  const isUnseen = useSeen(list.data?.sessions, current);
  const now = useNow();
  const filterInput = useRef<HTMLInputElement>(null);
  const setFilters = (filters: ListView['filters']) => setView({ ...view, filters });
  const toggleGroup = (key: string) =>
    setView({
      ...view,
      collapsed: view.collapsed.includes(key)
        ? view.collapsed.filter((k) => k !== key)
        : [...view.collapsed, key],
    });

  // The palette's "New session" (and a ticket's or a session's page) lands here with ?new and
  // what it knows: the dialog opens with it, the address forgets it.
  const openKey = openNew ? JSON.stringify(openNew) : null;
  useEffect(() => {
    if (openKey === null) return;
    // From the palette: what had the focus before it opened, when that is on this page.
    opener.current = takeFocus();
    setNewSeed(JSON.parse(openKey) as NewSessionSeed);
    void navigate({
      to: '/sessions/{-$id}',
      params: { id: id ?? undefined },
      search: {},
      replace: true,
    });
  }, [openKey, id, navigate]);

  const action = useHostedAction();
  const rename = useRenameHosted();
  const remove = useRemoveHosted();
  const reorder = useReorderHosted();

  const go = (to: string | null, focus: boolean) => {
    setFocusOnAttach(focus);
    void navigate({ to: '/sessions/{-$id}', params: { id: to ?? undefined } });
  };

  const fail = (what: string) => (error: Error) =>
    toast.error(what, { description: error.message });
  const actions: SessionListActions = {
    open: () => setFocusOnAttach(true),
    rename: (s, title) =>
      rename.mutate(
        { id: s.id, title },
        { onError: fail(`${TERMINAL.rename}: ${hostedTitle(s)}`) },
      ),
    stop: (s) =>
      action.mutate(
        { id: s.id, action: 'stop' },
        { onError: fail(`${TERMINAL.stop}: ${hostedTitle(s)}`) },
      ),
    wake: (s) =>
      action.mutate(
        { id: s.id, action: 'wake' },
        { onError: fail(`${TERMINAL.wake}: ${hostedTitle(s)}`) },
      ),
    remove: (s) => setRemoving(s),
    reorder: (ids) => reorder.mutate(ids, { onError: fail(TERMINAL.reorder) }),
    newSession: (seed, from) => openNewSession(seed, from),
  };

  /** Ctrl+\ in the terminal: the keys go back to the page, at the chosen row (else the bar). */
  const leave = () => {
    const row = document.querySelector<HTMLElement>('[data-session-link][data-active="true"]');
    if (row && row.offsetParent !== null && !full) {
      row.focus();
      return;
    }
    // The bar's first button shown (in full window, its Back button is hidden).
    const buttons = document.querySelectorAll<HTMLElement>('[data-terminal-bar] button');
    [...buttons].find((b) => b.offsetParent !== null)?.focus();
  };

  // The terminal alone in the window is there to be typed in: it takes the keys (and its size).
  // Back in the page, it takes this box's size again, whichever way full window was left.
  const wasFull = useRef(false);
  useEffect(() => {
    if (full) terminal.current?.focus();
    else if (wasFull.current) terminal.current?.fit();
    wasFull.current = full;
  }, [full]);

  /** Chooses a session; from the list (or the filter), the focus moves along to its row. */
  const choose = (to: string, focusRow: boolean) => {
    go(to, false);
    if (focusRow) requestAnimationFrame(() => rowLink(to)?.focus());
  };
  const inList = () =>
    document.activeElement?.closest('[data-session-link], [data-group-heading]') != null;
  // j and k follow the list as shown: across groups, past folded ones.
  const step = (by: 1 | -1) => {
    const next = stepFrom(shownIds, id, by);
    if (next) choose(next, inList());
  };
  // w: the next session that needs the owner, in the list's order; one a filter hides, too.
  const nextNeeds = () => {
    const pool = sorted.some((s) => stateOf(s) === 'needs')
      ? sorted
      : sortSessions(sessions, view.order);
    const next = nextNeedingYou(pool, id);
    if (!next) return false;
    const key = groupKeyOf(next, view.group);
    if (view.collapsed.includes(key)) toggleGroup(key);
    choose(next.id, inList());
  };
  // o: folds the group of the heading in focus, else the chosen session's.
  const foldGroup = () => {
    if (view.group === 'none') return false;
    const heading = document.activeElement?.getAttribute('data-group-heading');
    const key = heading ?? (current ? groupKeyOf(current, view.group) : null);
    if (!key) return false;
    toggleGroup(key);
    if (!heading && current && !view.collapsed.includes(key)) {
      // The chosen row folds away: the focus waits on its heading.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-group-heading="${CSS.escape(key)}"]`)?.focus(),
      );
    }
  };
  /** From the filter back to the list: the chosen row, else the first one shown. */
  const backToList = () => {
    const target = (id && shownIds.includes(id) ? id : shownIds[0]) ?? null;
    if (target) rowLink(target)?.focus();
  };
  /** Enter types in the terminal, unless it belongs to a button or another session's row. */
  const typeHere = () => {
    const el = document.activeElement;
    const control = el instanceof HTMLElement ? el.closest('a, button, [role="button"]') : null;
    if (control && control.getAttribute('data-active') !== 'true') return false;
    if (!id) return false;
    terminal.current?.focus();
  };
  useShortcuts('terminals', {
    'terminals.next': () => step(1),
    'terminals.prev': () => step(-1),
    'terminals.needsYou': nextNeeds,
    'terminals.search': () => {
      filterInput.current?.focus();
      filterInput.current?.select();
    },
    'terminals.toggleGroup': foldGroup,
    'terminals.focus': typeHere,
    'terminals.new': () => openNewSession({}),
    'terminals.full': () => (id ? setFull((f) => !f) : false),
  });

  const refused = list.error instanceof ApiError && list.error.status === 403;
  const look = current ? hostedLook(current) : null;
  // Brought over and never run here: no terminal to type in, so none to leave.
  const screenless = current ? current.state !== 'running' && current.startedAt === null : false;
  const empty = noneShown(view.filters);

  // The split: the list's width as the owner left it (else the window's default), kept in px as
  // the window changes; the terminal takes the rest.
  const wide = useWide();
  const listPanel = usePanelRef();
  const [listWidth] = useState(() => storedListWidth() ?? listDefault());

  const nav = (
    <nav
      aria-label={TERMINAL.list}
      className={cn(
        'flex h-full min-h-0 w-full flex-col rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]',
        id && 'max-md:hidden',
      )}
    >
      {/* The page's title is in the bar above; here it names the list for screen readers. */}
      <h1 tabIndex={-1} className="sr-only">
        {SESSIONS_PAGE}
      </h1>
      {list.data && !refused && (
        <div className="px-2 pt-2">
          <Button
            size="sm"
            data-new-session=""
            aria-keyshortcuts="n"
            className="h-8 w-full justify-start gap-2 rounded-full pointer-coarse:h-11"
            onClick={(event) => openNewSession({}, event.currentTarget)}
          >
            <Plus aria-hidden="true" />
            {TERMINAL.newSession}
            <Kbd aria-hidden="true" className="ml-auto bg-white/20 text-current max-md:hidden">
              N
            </Kbd>
          </Button>
        </div>
      )}
      {list.data && sessions.length > 0 && (
        <ListControls
          view={view}
          onView={setView}
          sessions={sessions}
          groupKeys={view.group === 'none' ? [] : groups.map((g) => g.key)}
          inputRef={filterInput}
          openHidden={Boolean(id && current && filtering && !filtered.some((s) => s.id === id))}
          matches={filtered.length > 0}
          shown={filtered.length}
          onSubmit={() => {
            const first = shownIds[0];
            if (first) choose(first, true);
          }}
          onLeave={backToList}
        />
      )}
      {list.data && !daemon && (
        <div
          role="status"
          className="mx-2 mb-2 rounded-xl bg-waiting-wash px-3 py-2.5 text-waiting-ink text-xs"
        >
          <p className="font-semibold">{TERMINAL.daemonTitle}</p>
          <p className="mt-0.5">
            <Phrase>{TERMINAL.daemonCommand}</Phrase> {TERMINAL.daemonAfter}
          </p>
        </div>
      )}
      {/* Rows truncate to the list's width: it never scrolls sideways, at any width. */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 pb-1.5">
        {list.isPending ? (
          <div role="status" aria-label="Loading" className="grid gap-1 p-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-11 rounded-xl" />
            ))}
          </div>
        ) : refused ? (
          <p className="px-3 py-2 text-muted-foreground text-sm">{list.error?.message}</p>
        ) : sessions.length === 0 ? (
          <div className="grid gap-3 px-3 py-3 text-sm">
            <p className="text-muted-foreground">{TERMINAL.noneList}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div role="status" className="grid justify-items-start gap-2 px-3 py-3 text-sm">
            <p className="text-muted-foreground">{empty.text}</p>
            <Button
              variant="secondary"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={() =>
                setFilters(empty.quickOnly ? { ...view.filters, quick: 'all' } : NO_FILTERS)
              }
            >
              {empty.quickOnly ? TERMINAL.showAll : TERMINAL.clearFilters}
            </Button>
          </div>
        ) : (
          <SessionList
            groups={groups}
            allIds={sessions.map((s) => s.id)}
            selected={id}
            actions={actions}
            daemon={daemon}
            renaming={renaming}
            onRenaming={setRenaming}
            dragOff={view.order === 'manual' ? null : TERMINAL.dragOff(TERMINAL.order[view.order])}
            byProject={view.group === 'project'}
            now={now}
            isUnseen={isUnseen}
            onToggleGroup={toggleGroup}
          />
        )}
      </div>
    </nav>
  );

  const box = (
    <section
      aria-label={current ? hostedTitle(current) : TERMINAL.noneOpen}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]',
        !id && 'max-md:hidden',
        full &&
          'fixed inset-0 z-50 rounded-none border-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
      )}
    >
      {id && current && look ? (
        <>
          <div
            data-terminal-bar=""
            className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3"
          >
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn('md:hidden pointer-coarse:size-11', full && 'hidden')}
              aria-label={TERMINAL.back}
              onClick={() => go(null, false)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <StateMark state={stateOf(current)} label={look.label} className="ml-1" />
            {barRenaming === current.id ? (
              <RenameField
                className="min-w-0 flex-1"
                title={current.title ?? ''}
                placeholder={hostedTitle({ ...current, title: null })}
                onDone={(next, how) => {
                  setBarRenaming(null);
                  if (next !== null) actions.rename(current, next.trim() || null);
                  // Saved or put back from the keyboard: the keys go back to the terminal.
                  if (how !== 'blur') terminal.current?.focus();
                }}
              />
            ) : (
              <div className="grid min-w-0 flex-1 leading-tight">
                <p data-terminal-title="" className="truncate font-medium">
                  {hostedTitle(current)}
                </p>
                <p
                  className={cn(
                    'truncate text-xs',
                    look.needsYou ? 'text-waiting-ink' : 'text-muted-foreground',
                  )}
                >
                  {look.needsYou && current.waitingFor
                    ? `${look.label} · ${current.waitingFor}`
                    : `${look.label} · ${shortPath(current.cwd)}`}
                </p>
              </div>
            )}
            {focused && !screenless && (
              <span className="hidden items-center gap-1.5 text-muted-foreground text-xs lg:flex [&_kbd]:bg-fill">
                <Keys keys={['Control+\\']} mac={mac} /> {TERMINAL.leaveKey}
              </span>
            )}
            {current.state === 'running' && (
              <Button
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-11 pointer-coarse:min-w-11"
                disabled={!daemon || action.isPending}
                onClick={() => actions.stop(current)}
              >
                <Square aria-hidden="true" />
                <span className="max-sm:sr-only">{TERMINAL.stop}</span>
              </Button>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-pressed={full}
                  aria-keyshortcuts="f"
                  className="pointer-coarse:size-11"
                  aria-label={full ? TERMINAL.leaveFullWindow : TERMINAL.fullWindow}
                  onClick={() => setFull((f) => !f)}
                >
                  {full ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {full ? TERMINAL.leaveFullWindow : TERMINAL.fullWindow} (F)
              </TooltipContent>
            </Tooltip>
            <DropdownMenu open={barMenu} onOpenChange={setBarMenu}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                  aria-label={`${hostedTitle(current)}: more`}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-48"
                onCloseAutoFocus={(event) => {
                  if (!keepFocus.current) return;
                  keepFocus.current = false;
                  event.preventDefault();
                }}
              >
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={(event) => {
                    event.preventDefault();
                    keepFocus.current = true;
                    setBarMenu(false);
                    setBarRenaming(current.id);
                  }}
                >
                  <Pencil aria-hidden="true" /> {TERMINAL.rename}
                </DropdownMenuItem>
                {current.state !== 'running' && (
                  <DropdownMenuItem
                    className={TOUCH_ITEM}
                    disabled={!daemon}
                    onSelect={() => actions.wake(current)}
                  >
                    <Play aria-hidden="true" />{' '}
                    {current.state === 'sleeping' ? TERMINAL.wake : TERMINAL.resume}
                  </DropdownMenuItem>
                )}
                {current.claudeSessionId && (
                  <DropdownMenuItem asChild className={cn('text-popover-foreground', TOUCH_ITEM)}>
                    <Link to="/s/$id" params={{ id: current.claudeSessionId }}>
                      <ExternalLink aria-hidden="true" /> {TERMINAL.openSessionPage}
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  variant="destructive"
                  onSelect={() => setRemoving(current)}
                >
                  <Trash2 aria-hidden="true" /> {TERMINAL.remove}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <TerminalView
            ref={terminal}
            sessionId={id}
            autoFocus={focusOnAttach}
            onSession={hear}
            onLeave={leave}
            onFocusChange={setFocused}
            elsewhere={current.liveElsewhere === true}
          />
        </>
      ) : id && list.data && !known ? (
        <EmptyState
          icon={Trash2}
          title={TERMINAL.removedTitle}
          className="m-auto border-0 bg-transparent"
        >
          <p>{TERMINAL.removedBody}</p>
        </EmptyState>
      ) : id ? (
        <div className="grid flex-1 place-items-center">
          <Skeleton className="h-6 w-48" />
        </div>
      ) : (
        <EmptyState
          icon={refused ? ServerOff : SquareTerminal}
          title={
            refused
              ? TERMINAL.offTitle
              : list.data && sessions.length === 0
                ? TERMINAL.noneTitle
                : TERMINAL.noneOpen
          }
          className="m-auto border-0 bg-transparent"
          action={
            refused ? undefined : (
              <>
                <Button onClick={(event) => openNewSession({}, event.currentTarget)}>
                  <Plus aria-hidden="true" /> {TERMINAL.newSession}
                </Button>
                {list.data && sessions.length === 0 && (
                  <Button variant="outline" onClick={() => setHerdrOpen(true)}>
                    <ArrowDownToLine aria-hidden="true" /> {TERMINAL.importHerdr}
                  </Button>
                )}
              </>
            )
          }
        >
          <p>
            {refused
              ? list.error?.message
              : list.data && sessions.length === 0
                ? TERMINAL.noneBody
                : TERMINAL.pickOne}
          </p>
        </EmptyState>
      )}
    </section>
  );

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <AppHeader
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11 pointer-coarse:min-w-11"
              onClick={() => setHerdrOpen(true)}
            >
              <ArrowDownToLine aria-hidden="true" />
              <span className="max-md:sr-only">{TERMINAL.importHerdr}</span>
            </Button>
            {/* Beside the list on a wide screen; here for a phone, whose list is hidden while a
                session is open. */}
            <Button
              size="sm"
              className={cn(
                'pointer-coarse:h-11 pointer-coarse:min-w-11 md:hidden',
                !id && 'hidden',
              )}
              onClick={(event) => openNewSession({}, event.currentTarget)}
              aria-keyshortcuts="n"
            >
              <Plus aria-hidden="true" />
              <span className="max-sm:sr-only">{TERMINAL.newSession}</span>
            </Button>
          </>
        }
      >
        <p className="truncate font-medium">{SESSIONS_PAGE}</p>
      </AppHeader>
      {/* Over the page, not above it: the terminal's box keeps its size while the server
          restarts, so the session is not resized by a banner. */}
      <div className="relative z-30 h-0 shrink-0">
        <div className="pointer-events-none absolute inset-x-0 top-0 [&_p]:shadow-lg">
          <ConnectionBanner />
        </div>
      </div>

      <div
        id="main"
        tabIndex={-1}
        className="flex min-h-0 flex-1 gap-3 px-2 pt-3 pb-2 outline-none sm:px-3 sm:pb-3 md:gap-0"
      >
        {wide ? (
          <ResizablePanelGroup
            orientation="horizontal"
            className="min-h-0"
            onLayoutChanged={(_, meta) => {
              const px = listPanel.current?.getSize().inPixels;
              if (meta.isUserInteraction && px) writeStored(LIST_WIDTH_KEY, String(Math.round(px)));
            }}
          >
            <ResizablePanel
              id="list"
              panelRef={listPanel}
              defaultSize={`${listWidth}px`}
              minSize={`${LIST_MIN}px`}
              maxSize="50%"
              groupResizeBehavior="preserve-pixel-size"
            >
              {nav}
            </ResizablePanel>
            {/* Dragging it takes the focus from the terminal: given back once the drag ends, the
                terminal takes its new size as it does after a window resize. */}
            <ResizableHandle
              aria-label={TERMINAL.resizeList}
              title={TERMINAL.resizeListHint}
              disableDoubleClick
              // The separator sets its own onFocus; the capture phase is left to the page.
              onFocusCapture={(event) => {
                // Only a pointer takes the focus here from the terminal (it keeps Tab).
                const from = event.relatedTarget;
                if (!(from instanceof Element) || !from.closest('[data-terminal]')) return;
                window.addEventListener(
                  'pointerup',
                  () => requestAnimationFrame(() => terminal.current?.focus()),
                  { once: true, capture: true },
                );
              }}
              onDoubleClick={() => {
                writeStored(LIST_WIDTH_KEY, '');
                listPanel.current?.resize(`${listDefault()}px`);
              }}
              className="w-3 bg-transparent before:absolute before:top-1/2 before:left-1/2 before:h-10 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-foreground/20 before:opacity-0 before:transition-[opacity,background-color] after:w-3 focus-visible:ring-0 focus-visible:ring-offset-0 data-[separator=active]:before:bg-primary data-[separator=active]:before:opacity-100 data-[separator=focus]:before:bg-ring data-[separator=focus]:before:opacity-100 data-[separator=hover]:before:opacity-100"
            />
            <ResizablePanel id="terminal" minSize="320px" className="flex h-full min-h-0">
              {box}
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          <>
            {nav}
            {box}
          </>
        )}
      </div>

      <NewSessionDialog
        open={newSeed !== null}
        onOpenChange={(open) => {
          if (!open) setNewSeed(null);
        }}
        seed={newSeed ?? {}}
        context={{ current: current ?? null, filterKeys: view.filters.projects }}
        returnFocus={() => {
          if (opener.current?.isConnected) return opener.current;
          // What opened it is gone (another page's button): the list's New session button.
          const buttons = document.querySelectorAll<HTMLElement>('[data-new-session]');
          return [...buttons].find((b) => b.offsetParent !== null) ?? null;
        }}
        onStarted={(s) => {
          setNewSeed(null);
          go(s.id, true);
        }}
      />
      <HerdrDialog open={herdrOpen} onOpenChange={setHerdrOpen} />
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing ? TERMINAL.removeTitle(hostedTitle(removing)) : ''}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {TERMINAL.removeBody}
              {removing?.state === 'running' && <> {TERMINAL.removeRunning}</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{TERMINAL.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = removing;
                if (!target) return;
                remove.mutate(target.id, {
                  onSuccess: () => {
                    if (target.id === id) go(null, false);
                  },
                  onError: fail(`${TERMINAL.remove}: ${hostedTitle(target)}`),
                });
              }}
            >
              {TERMINAL.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
