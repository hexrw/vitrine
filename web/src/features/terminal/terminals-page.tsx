// The Terminals page: the sessions Vitrine runs in its own terminals on the left, the chosen one's
// terminal filling the rest. On a phone, one at a time: the list, then the terminal. Only the
// terminal on screen holds a connection.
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
import { useEffect, useRef, useState } from 'react';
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
import { StatusDot } from '@/components/status-dot';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { TERMINALS } from '@/lib/glossary';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, hostedTitle, shortPath } from '@/lib/hosted';
import { cn } from '@/lib/utils';
import { Keys, onMac } from '../shortcuts/keys-view';
import { HerdrDialog } from './herdr-dialog';
import { NewSessionDialog } from './new-session-dialog';
import { SessionList, type SessionListActions } from './session-list';
import { TerminalView, type TerminalViewHandle } from './terminal-view';

export function TerminalsPage({ id, openNew }: { id: string | null; openNew: boolean }) {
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

  const [newOpen, setNewOpen] = useState(openNew);
  const [herdrOpen, setHerdrOpen] = useState(false);
  const [removing, setRemoving] = useState<HostedSession | null>(null);
  const [full, setFull] = useState(false);
  const [focused, setFocused] = useState(false);
  const [focusOnAttach, setFocusOnAttach] = useState(true);
  const terminal = useRef<TerminalViewHandle>(null);
  const mac = onMac();

  useDocumentTitle(current ? `${hostedTitle(current)} – ${TERMINALS}` : TERMINALS);

  // The palette's "New session" lands here with ?new: the dialog opens, the address forgets it.
  useEffect(() => {
    if (!openNew) return;
    setNewOpen(true);
    void navigate({
      to: '/terminals/{-$id}',
      params: { id: id ?? undefined },
      search: {},
      replace: true,
    });
  }, [openNew, id, navigate]);

  const action = useHostedAction();
  const rename = useRenameHosted();
  const remove = useRemoveHosted();
  const reorder = useReorderHosted();

  const go = (to: string | null, focus: boolean) => {
    setFocusOnAttach(focus);
    void navigate({ to: '/terminals/{-$id}', params: { id: to ?? undefined } });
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

  const step = (by: 1 | -1) => {
    if (sessions.length === 0) return;
    const at = sessions.findIndex((s) => s.id === id);
    const next = sessions[at < 0 ? 0 : (at + by + sessions.length) % sessions.length];
    if (!next) return;
    // From the list, the focus moves along with the choice.
    const inList = document.activeElement?.hasAttribute('data-session-link') === true;
    go(next.id, false);
    if (inList) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`[data-session-link][href$="/${CSS.escape(next.id)}"]`)
          ?.focus(),
      );
    }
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
    'terminals.focus': typeHere,
    'terminals.new': () => setNewOpen(true),
    'terminals.full': () => (id ? setFull((f) => !f) : false),
  });

  const refused = list.error instanceof ApiError && list.error.status === 403;
  const look = current ? hostedLook(current) : null;

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <AppHeader
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setHerdrOpen(true)}>
              <ArrowDownToLine aria-hidden="true" />
              <span className="max-md:sr-only">{TERMINAL.importHerdr}</span>
            </Button>
            <Button size="sm" onClick={() => setNewOpen(true)} aria-keyshortcuts="n">
              <Plus aria-hidden="true" />
              <span className="max-sm:sr-only">{TERMINAL.newSession}</span>
            </Button>
          </>
        }
      >
        <p className="truncate font-medium">{TERMINALS}</p>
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
        className="flex min-h-0 flex-1 gap-3 px-2 pt-3 pb-2 outline-none sm:px-3 sm:pb-3"
      >
        <nav
          aria-label={TERMINAL.list}
          className={cn(
            'flex min-h-0 w-full shrink-0 flex-col rounded-2xl border border-black/[0.06] bg-card md:w-72 lg:w-80 dark:border-white/[0.08]',
            id && 'max-md:hidden',
          )}
        >
          <div className="flex items-baseline justify-between gap-3 px-4 pt-3.5 pb-2">
            <h1 tabIndex={-1} className="font-semibold text-[17px] tracking-[-0.01em] outline-none">
              {TERMINALS}
            </h1>
            {list.data && sessions.length > 0 && (
              <span className="text-muted-foreground text-xs">
                {TERMINAL.count(sessions.length)}
              </span>
            )}
          </div>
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
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
            {list.isPending ? (
              <div role="status" aria-label="Loading" className="grid gap-1 p-1">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-13 rounded-xl" />
                ))}
              </div>
            ) : refused ? (
              <p className="px-3 py-2 text-muted-foreground text-sm">{list.error?.message}</p>
            ) : sessions.length === 0 ? (
              <div className="grid gap-3 px-3 py-2 text-sm">
                <p className="text-muted-foreground">{TERMINAL.noneBody}</p>
              </div>
            ) : (
              <SessionList
                sessions={sessions}
                selected={id}
                actions={actions}
                daemon={daemon}
                renaming={renaming}
                onRenaming={setRenaming}
              />
            )}
          </div>
        </nav>

        <section
          aria-label={current ? hostedTitle(current) : TERMINAL.one}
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
                  className={cn('md:hidden', full && 'hidden')}
                  aria-label={TERMINAL.back}
                  onClick={() => go(null, false)}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <StatusDot status={look.dot} className="ml-1" />
                <div className="grid min-w-0 flex-1 leading-tight">
                  <p className="truncate font-medium">{hostedTitle(current)}</p>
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
                {focused && (
                  <span className="hidden items-center gap-1.5 text-muted-foreground text-xs lg:flex [&_kbd]:bg-fill">
                    <Keys keys={['Control+\\']} mac={mac} /> {TERMINAL.leaveKey}
                  </span>
                )}
                {current.state === 'running' && (
                  <Button
                    variant="ghost"
                    size="sm"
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
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${hostedTitle(current)}: more`}
                    >
                      <Ellipsis aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    {!full && (
                      <DropdownMenuItem
                        className="max-md:hidden"
                        onSelect={() => setRenaming(current.id)}
                      >
                        <Pencil aria-hidden="true" /> {TERMINAL.rename}
                      </DropdownMenuItem>
                    )}
                    {current.state !== 'running' && (
                      <DropdownMenuItem disabled={!daemon} onSelect={() => actions.wake(current)}>
                        <Play aria-hidden="true" />{' '}
                        {current.state === 'sleeping' ? TERMINAL.wake : TERMINAL.resume}
                      </DropdownMenuItem>
                    )}
                    {current.claudeSessionId && (
                      <DropdownMenuItem asChild>
                        <Link to="/s/$id" params={{ id: current.claudeSessionId }}>
                          <ExternalLink aria-hidden="true" /> {TERMINAL.openSessionPage}
                        </Link>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(current)}>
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
                    : TERMINAL.one
              }
              className="m-auto border-0 bg-transparent"
              action={
                refused ? undefined : (
                  <>
                    <Button onClick={() => setNewOpen(true)}>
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
      </div>

      <NewSessionDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onStarted={(s) => {
          setNewOpen(false);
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
