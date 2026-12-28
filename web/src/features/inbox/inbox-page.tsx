// The Inbox (docs/inbox.md): what happened that is worth knowing, newest first, by day. A row
// opens to its text and marks itself read; it goes to what it is about; it is dismissed, or its
// kind muted. Every action has a key (lib/keymap.ts, the inbox scope). Text a session sent is
// shown as text only, and every link is a path inside the app.
import type { InboxNotification } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import {
  BellOff,
  CheckCheck,
  ChevronDown,
  CircleDot,
  Copy,
  Inbox,
  Mail,
  MailOpen,
  PanelTopOpen,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { useDismiss, useMarkRead, useRestoreInbox } from '@/api/inbox';
import { usePatchSettings } from '@/api/mutations';
import { boardQuery, inboxQuery, settingsQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { FilterMenu } from '@/components/filter-menu';
import { oneTabStop } from '@/components/one-tab-stop';
import { PageFrame, PageTitle } from '@/components/page-frame';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { SkipTarget } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { Chips } from '@/features/session/insights/parts';
import { useShortcuts } from '@/features/shortcuts/registry';
import { copyText } from '@/features/terminal/clipboard';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { phoneNow } from '@/hooks/use-phone';
import { useSaveSetting } from '@/hooks/use-save-setting';
import { clockTime, stamp } from '@/lib/format';
import { INBOX, INBOX_PAGE, kindLabel } from '@/lib/glossary-inbox';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMOTE } from '@/lib/glossary-remote';
import {
  appPath,
  filterInbox,
  foldDay,
  groupByDay,
  type InboxLine,
  type InboxSearch,
  inboxCounts,
  lineIds,
  namedLines,
  senderOfNotice,
  stepTo,
} from '@/lib/inbox';
import { canDismiss, canMute, type InboxAction, inboxMenu } from '@/lib/inbox-menu';
import { menuIn, pageShows } from '@/lib/modes';
import { focusAfter } from '@/lib/row-menu';
import { UNDO_TOAST_MS } from '@/lib/swipe';
import { cn } from '@/lib/utils';
import { kindIcon } from './kind-icon';

const ALL_KINDS = '*';

/** Focuses a row's own button, once it is drawn. */
const focusRow = (id: string | null) =>
  requestAnimationFrame(() => {
    if (!id) return;
    const row = document.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(id)}"]`);
    row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
  });

/** The row whose button (or anything in it) has focus: a notice's id, or a folded row's. */
const focusedRow = (): string | null => {
  const row = document.activeElement?.closest('[data-notification], [data-inbox-fold]');
  return row?.getAttribute('data-notification') ?? row?.getAttribute('data-inbox-fold') ?? null;
};

interface RowActions {
  toggle: (n: InboxNotification) => void;
  go: (n: InboxNotification) => void;
  /** Opens one of the pages a folded notice names. */
  goTo: (n: InboxNotification, path: string) => void;
  /** Marks it read (true) or unread again (false). */
  read: (n: InboxNotification, read: boolean) => void;
  dismiss: (n: InboxNotification) => void;
  mute: (n: InboxNotification) => void;
}

/**
 * The Inbox's menu, for the row it opened on (a right-click, the menu key, Shift+F10, a long
 * press or the row's "more" button): what its keys and buttons do, by the same names.
 */
function InboxRowMenu({
  menu,
  isOpen,
  actions,
}: {
  menu: RowMenuControl<InboxNotification>;
  isOpen: (n: InboxNotification) => boolean;
  actions: RowActions;
}) {
  const modes = useMode();
  const run = (n: InboxNotification, id: InboxAction) => {
    switch (id) {
      case 'open':
        actions.toggle(n);
        return;
      case 'go':
        actions.go(n);
        return;
      case 'read':
        actions.read(n, n.readAt === null);
        return;
      case 'dismiss':
        // As e on the row: its button holds the focus, which moves on to the next row.
        document.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(n.id)}"]`)?.focus();
        actions.dismiss(n);
        return;
      case 'copy':
        copyText([n.title, n.body].filter(Boolean).join('\n\n'), ROW_MENU.what.text);
        return;
      case 'mute':
        actions.mute(n);
        return;
    }
  };
  return (
    <RowMenu menu={menu} label={(n) => ROW_MENU.menuFor(n.title)}>
      {(n) => (
        <MenuEntries<InboxAction>
          entries={menuIn(
            inboxMenu(n, {
              open: isOpen(n),
              path: appPath(n.about?.path),
              kind: kindLabel(n.kind),
              away: isPairedDevice(),
            }),
            'inbox',
            modes.ctx,
          )}
          run={(id) => run(n, id)}
          icons={{
            open: PanelTopOpen,
            go: SquareArrowOutUpRight,
            read: n.readAt ? Mail : MailOpen,
            dismiss: X,
            copy: Copy,
            mute: BellOff,
          }}
        />
      )}
    </RowMenu>
  );
}

/** A link to a page of the app from a row: a plain click also marks the row read (`go`). */
function PageLink({
  path,
  go,
  className,
  children,
}: {
  path: string;
  go: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={path}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        go();
      }}
      className={cn('text-link no-underline hover:underline', className)}
    >
      {children}
    </a>
  );
}

function Row({
  n,
  open,
  now,
  actions,
  menu,
}: {
  n: InboxNotification;
  open: boolean;
  now: number;
  actions: RowActions;
  menu: RowMenuControl<InboxNotification>;
}) {
  const bodyId = useId();
  const titleId = useId();
  const unread = n.readAt === null;
  const warning = n.severity === 'warning';
  const Icon = kindIcon(n.kind);
  const path = appPath(n.about?.path);
  const lines = namedLines(n);
  const sender = senderOfNotice(n);
  const kind = kindLabel(n.kind);
  // On a phone a swipe to the left dismisses it; the toast's Undo brings it back.
  const dismissible = canDismiss(n.kind, isPairedDevice());
  const swipe = useRowSwipe(
    dismissible
      ? { label: INBOX.dismiss, icon: X, acts: true, run: () => actions.dismiss(n) }
      : null,
    menu.triggers(n),
  );
  return (
    <li
      data-notification={n.id}
      data-unread={unread ? '' : undefined}
      aria-labelledby={titleId}
      className="group/row relative"
      {...swipe.row}
    >
      {swipe.strip}
      <div className="flex flex-wrap items-start gap-3 px-3 py-3 sm:px-4">
        <span
          aria-hidden="true"
          className={cn('mt-[0.9rem] size-2 shrink-0 rounded-full', unread && 'bg-primary')}
        />
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-fill text-muted-foreground',
            warning && 'bg-destructive/10 text-destructive',
          )}
        >
          <Icon className="size-4" />
        </span>
        {/* One column that may shrink below its words' widest line, so a long title wraps. */}
        <div className="grid min-w-0 flex-[1_1_14rem] grid-cols-[minmax(0,1fr)] gap-0.5 phone:flex-[1_1_0%]">
          <button
            type="button"
            data-inbox-row={n.id}
            data-row-focus=""
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => actions.toggle(n)}
            className="-mx-1 rounded-md px-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span id={titleId} className={cn('break-words leading-6', unread && 'font-semibold')}>
              {unread && <span className="sr-only">{INBOX.unreadMark}: </span>}
              {warning && <span className="sr-only">{INBOX.severityWord.warning}: </span>}
              {n.title}
            </span>
          </button>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
            <span>{kind}</span>
            {/* On a phone beside the kind, so the row's right holds its menu alone. */}
            <time dateTime={new Date(n.latestAt).toISOString()} className="hidden phone:inline">
              {clockTime(n.latestAt)}
            </time>
            {n.severity === 'notice' && <span>{INBOX.severityWord.notice}</span>}
            {n.about && (
              <span className="inline-flex min-w-0 max-w-full items-baseline gap-1">
                <span>{INBOX.about}</span>
                {path ? (
                  // A finger gets 44 px of the row's height; the words alone are cut, not that.
                  <PageLink
                    path={path}
                    go={() => actions.go(n)}
                    className="relative min-w-0 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3.5"
                  >
                    <span className="block truncate">{n.about.label}</span>
                  </PageLink>
                ) : (
                  <span className="min-w-0 truncate">
                    {n.about.label} ({INBOX.gone})
                  </span>
                )}
              </span>
            )}
            {n.count > 1 && (
              <span className="tabular-nums" title={INBOX.times(n.count)}>
                <span aria-hidden="true">{INBOX.timesShort(n.count)}</span>
                <span className="sr-only">{INBOX.times(n.count)}</span>
              </span>
            )}
          </p>
          <div id={bodyId} hidden={!open} className="mt-2 grid gap-3">
            {open && (
              <>
                {lines ? (
                  // Several folded into one, each perhaps about another page: each name opens its own.
                  <div className="max-w-[70ch] text-sm leading-6">
                    <ul data-inbox-members="">
                      {lines.named.map(({ title, path: to }, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: two may share a title; the order is the server's
                        <li key={i} className="break-words">
                          {to ? (
                            <PageLink path={to} go={() => actions.goTo(n, to)}>
                              {title}
                            </PageLink>
                          ) : (
                            title
                          )}
                        </li>
                      ))}
                    </ul>
                    {lines.rest && <p>{lines.rest}</p>}
                  </div>
                ) : (
                  n.body && (
                    <p className="max-w-[70ch] whitespace-pre-wrap break-words text-sm leading-6">
                      {n.body}
                    </p>
                  )
                )}
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
                  <span>
                    {INBOX.lastAt(stamp(n.latestAt, now))}
                    {n.count > 1 && `, ${INBOX.firstAt(stamp(n.createdAt, now))}`}
                  </span>
                  {sender && (
                    <PageLink path={sender.path} go={() => actions.goTo(n, sender.path)}>
                      {INBOX.from(sender.label)}
                    </PageLink>
                  )}
                  {n.from === 'outside' && <span>{INBOX.fromOutside}</span>}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {path && n.about && (
                    <Button size="sm" variant="secondary" onClick={() => actions.go(n)}>
                      <SquareArrowOutUpRight aria-hidden="true" />
                      <span className="max-w-[16rem] truncate">{INBOX.goTo(n.about.label)}</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => actions.read(n, n.readAt === null)}
                  >
                    {n.readAt ? <Mail aria-hidden="true" /> : <MailOpen aria-hidden="true" />}
                    {n.readAt ? INBOX.markUnread : INBOX.markRead}
                  </Button>
                  {dismissible && (
                    <Button size="sm" variant="ghost" onClick={() => actions.dismiss(n)}>
                      <X aria-hidden="true" />
                      {INBOX.dismiss}
                    </Button>
                  )}
                  {canMute(n.kind) && (
                    <Button size="sm" variant="ghost" onClick={() => actions.mute(n)}>
                      <BellOff aria-hidden="true" />
                      {INBOX.mute(kind)}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <time
            dateTime={new Date(n.latestAt).toISOString()}
            title={stamp(n.latestAt, now)}
            className="mr-1 text-muted-foreground text-xs tabular-nums phone:hidden"
          >
            {clockTime(n.latestAt)}
          </time>
          {dismissible && (
            <Button
              variant="ghost"
              size="icon-sm"
              // On a phone: a swipe, the row's menu, and the button under its text once it is open.
              className="pointer-coarse:size-11 phone:hidden"
              aria-label={`${INBOX.dismiss}: ${n.title}`}
              title={INBOX.dismiss}
              onClick={() => actions.dismiss(n)}
            >
              <X aria-hidden="true" />
            </Button>
          )}
          <MoreButton
            name={n.title}
            expanded={menu.isOpenFor(n)}
            onOpen={(button) => menu.openAt(n, button, 'button')}
            className="pointer-coarse:size-11"
          />
        </div>
      </div>
    </li>
  );
}

/**
 * A day's housekeeping of one kind as one row (lib/inbox.ts, foldDay): its kind, how often, and the
 * newest one's title; opened, every notice in it as a row of its own.
 */
function FoldRow({
  line,
  open,
  onToggle,
  onDismiss,
  children,
}: {
  line: Extract<InboxLine, { fold: string }>;
  open: boolean;
  onToggle: () => void;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const listId = useId();
  const Icon = kindIcon(line.kind);
  const unread = line.items.some((n) => n.readAt === null);
  const title = INBOX.folded(kindLabel(line.kind), line.count);
  const newest = line.items[0];
  return (
    <li>
      <div data-inbox-fold={line.fold} className="flex items-start gap-3 px-3 py-3 sm:px-4">
        <span
          aria-hidden="true"
          className={cn('mt-[0.9rem] size-2 shrink-0 rounded-full', unread && 'bg-primary')}
        />
        <span
          aria-hidden="true"
          className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-fill text-muted-foreground"
        >
          <Icon className="size-4" />
        </span>
        <button
          type="button"
          data-inbox-row={line.fold}
          aria-expanded={open}
          aria-controls={listId}
          onClick={onToggle}
          className="-mx-1 grid min-w-0 flex-1 gap-0.5 rounded-md px-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span
            className={cn('flex min-w-0 items-center gap-1.5 leading-6', unread && 'font-semibold')}
          >
            {unread && <span className="sr-only">{INBOX.unreadMark}: </span>}
            <span className="min-w-0 break-words">{title}</span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-180',
              )}
            />
          </span>
          {newest && !open && (
            <span className="truncate text-muted-foreground text-xs">{newest.title}</span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {newest && (
            <time
              dateTime={new Date(newest.latestAt).toISOString()}
              className="mr-1 text-muted-foreground text-xs tabular-nums"
            >
              {clockTime(newest.latestAt)}
            </time>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={`${INBOX.dismiss}: ${title}`}
            title={INBOX.dismiss}
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <ul id={listId} hidden={!open} className="divide-y border-t">
        {open && children}
      </ul>
    </li>
  );
}

/** The notifications are one Tab stop: ↑ ↓ move between them, Tab walks the one in focus, then out. */
const INBOX_KEYS = oneTabStop({
  items: '[data-inbox-row]',
  current: ['[data-inbox-row][aria-expanded="true"]', '[data-inbox-row]'],
  keepTab: '[data-notification], [data-inbox-fold]',
});

export function InboxPage() {
  useDocumentTitle(INBOX_PAGE);
  // The simple mode has no Everything, where unread sessions are listed (lib/modes.ts).
  const everything = pageShows('/everything', useMode().ctx);
  const now = useNow();
  const router = useRouter();
  const search: InboxSearch = useSearch({ from: '/inbox' });
  const navigate = useNavigate({ from: '/inbox' });
  const { data } = useQuery(inboxQuery());
  const settings = useQuery(settingsQuery).data?.settings;
  const unreadSessions =
    useQuery({
      ...boardQuery,
      select: (board) => board.sessions.filter((s) => s.unread && !s.archived).length,
    }).data ?? 0;
  const markRead = useMarkRead();
  const dismiss = useDismiss();
  const patchSettings = usePatchSettings();
  const saveSetting = useSaveSetting();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const menu = useRowMenu<InboxNotification>((a, b) => a.id === b.id);

  const all = data?.notifications ?? [];
  const counts = inboxCounts(all);
  const shown = filterInbox(all, search);
  const days = groupByDay(shown, now);
  // One kind chosen in Filters: every notice of it, none folded.
  const lines = days.map((d) =>
    search.kind ? d.items.map((item): InboxLine => ({ fold: null, item })) : foldDay(d),
  );
  const ids = lineIds(lines.flat(), open);
  const readCount = all.filter((n) => n.readAt !== null).length;

  const set = (patch: Partial<InboxSearch>) =>
    void navigate({
      search: (prev) => {
        const next = { ...prev, ...patch };
        return {
          show: next.show === 'unread' ? 'unread' : undefined,
          kind: next.kind || undefined,
          severity: next.severity || undefined,
        };
      },
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  // A kind filter on a kind no longer listed shows everything again.
  useEffect(() => {
    if (data && search.kind && !counts.kinds.some((k) => k.kind === search.kind)) {
      set({ kind: undefined });
    }
  });

  const failed = (error: Error) => toastFailure(INBOX.failed, error);
  // Undo after Dismiss: back as they were, read or not.
  const restore = useRestoreInbox();
  const undo = (gone: readonly InboxNotification[]) =>
    restore.mutate(
      gone.map((n) => ({ id: n.id, readAt: n.readAt, dismissedAt: null })),
      { onError: (error) => toastFailure(INBOX.restoreFailed, error) },
    );
  const read = (n: InboxNotification, makeRead: boolean) =>
    markRead.mutate({ ids: [n.id], read: makeRead }, { onError: failed });
  const goTo = (n: InboxNotification, path: string) => {
    if (n.readAt === null) read(n, true);
    void router.history.push(path);
  };
  const flip = (id: string) =>
    setOpen((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /** Dismisses these, the focus going on from `from` (their row), with Undo in the toast. */
  const dismissThese = (
    gone: readonly InboxNotification[],
    { from, what }: { from: readonly string[]; what: string },
  ) => {
    const after = focusAfter(ids, from);
    const hadFocus = from.includes(focusedRow() ?? '');
    dismiss.mutate(
      gone.map((n) => n.id),
      {
        onError: failed,
        onSuccess: () =>
          toast.success(INBOX.dismissed, {
            description: what,
            id: 'inbox',
            ...(phoneNow() ? { duration: UNDO_TOAST_MS } : {}),
            action: { label: INBOX.undo, onClick: () => undo(gone) },
          }),
      },
    );
    if (hadFocus) focusRow(after);
  };
  const actions: RowActions = {
    toggle: (n) => {
      const opening = !open.has(n.id);
      flip(n.id);
      if (opening && n.readAt === null) read(n, true);
    },
    go: (n) => {
      const path = appPath(n.about?.path);
      if (path) goTo(n, path);
    },
    goTo,
    read,
    dismiss: (n) => {
      if (!canDismiss(n.kind, isPairedDevice())) {
        toast(REMOTE.dismissOnMac, { id: 'inbox' });
        return;
      }
      dismissThese([n], { from: [n.id], what: n.title });
    },
    mute: (n) => {
      const before = settings?.inboxMuted ?? [];
      if (before.includes(n.kind) || !canMute(n.kind)) return;
      const label = kindLabel(n.kind);
      patchSettings.mutate(
        { inboxMuted: [...before, n.kind] },
        {
          onError: failed,
          onSuccess: () =>
            toast.success(INBOX.muted(label), {
              id: 'inbox',
              description: INBOX.muteHint,
              action: {
                label: INBOX.unmute,
                onClick: () => saveSetting({ inboxMuted: before }),
              },
            }),
        },
      );
    },
  };
  const dismissRead = () => {
    if (readCount === 0) {
      toast(INBOX.nothingRead, { id: 'inbox' });
      return;
    }
    // Those the server leaves on a paired device are not brought back either.
    const gone = all.filter((n) => n.readAt !== null && canDismiss(n.kind, isPairedDevice()));
    dismiss.mutate(null, {
      onError: failed,
      onSuccess: ({ changed }) =>
        toast.success(INBOX.dismissedMany(changed), {
          id: 'inbox',
          action: { label: INBOX.undo, onClick: () => undo(gone) },
        }),
    });
  };

  /** Marks read every unread notification the filters list, with Undo in the toast. */
  const unreadShown = shown.filter((n) => n.readAt === null);
  const readAll = () => {
    const fresh = unreadShown;
    if (fresh.length === 0) {
      toast(INBOX.nothingUnread, { id: 'inbox' });
      return;
    }
    markRead.mutate(
      { ids: fresh.map((n) => n.id), read: true },
      {
        onError: failed,
        onSuccess: () =>
          toast.success(INBOX.readMany(fresh.length), {
            id: 'inbox',
            action: { label: INBOX.undo, onClick: () => undo(fresh) },
          }),
      },
    );
  };

  // The row the keys act on: the one with focus.
  const withRow = (fn: (n: InboxNotification) => void) => () => {
    const id = focusedRow();
    const n = id ? shown.find((x) => x.id === id) : undefined;
    if (!n) return false;
    fn(n);
  };
  useShortcuts('inbox', {
    'inbox.next': () => focusRow(stepTo(ids, focusedRow(), 1)),
    'inbox.prev': () => focusRow(stepTo(ids, focusedRow(), -1)),
    'inbox.go': withRow(actions.go),
    'inbox.read': withRow((n) => read(n, n.readAt === null)),
    'inbox.dismiss': withRow(actions.dismiss),
    'inbox.dismissRead': dismissRead,
    'inbox.readAll': readAll,
    'inbox.mute': withRow(actions.mute),
    'inbox.unread': () => set({ show: search.show === 'unread' ? undefined : 'unread' }),
  });

  const row = (n: InboxNotification) => (
    <Row key={n.id} n={n} open={open.has(n.id)} now={now} actions={actions} menu={menu} />
  );

  const keepDays = settings?.inboxKeepDays ?? 30;
  const filtered = !!(search.show || search.kind || search.severity);

  return (
    <PageFrame
      crumb={INBOX_PAGE}
      underBoard={false}
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={readCount === 0}
          aria-keyshortcuts="c"
          title={INBOX.dismissAllReadLong}
          onClick={dismissRead}
        >
          <CheckCheck aria-hidden="true" />
          {INBOX.dismissAllRead}
        </Button>
      }
    >
      <InboxRowMenu menu={menu} isOpen={(n) => open.has(n.id)} actions={actions} />
      <PageTitle>
        {INBOX_PAGE}
        {counts.unread > 0 && (
          <span className="ml-2 font-normal text-muted-foreground tabular-nums">
            {counts.unread}
          </span>
        )}
      </PageTitle>
      <p className="mt-1 max-w-[70ch] text-muted-foreground">
        {INBOX.intro} {INBOX.kept(keepDays)}{' '}
        <Link
          to="/settings"
          search={{ q: 'inbox' }}
          data-touch=""
          className="no-underline hover:underline"
        >
          {INBOX.keptLink}
        </Link>
      </p>
      {unreadSessions > 0 && everything && (
        <p className="mt-3 flex items-start gap-2 text-sm">
          <CircleDot aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="flex min-w-0 flex-wrap items-center gap-x-2">
            <span>{INBOX.unreadSessions(unreadSessions)}</span>
            <Link
              to="/everything"
              search={{ unread: true }}
              data-touch=""
              className="no-underline hover:underline"
            >
              {INBOX.unreadSessionsLink}
            </Link>
          </span>
        </p>
      )}

      {all.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <Chips
            label={INBOX.show}
            value={search.show ?? 'all'}
            options={[
              {
                value: 'all',
                label: (
                  <>
                    {INBOX.all}{' '}
                    <span className="text-muted-foreground tabular-nums">{counts.all}</span>
                  </>
                ),
              },
              {
                value: 'unread',
                label: (
                  <>
                    {INBOX.unread}{' '}
                    <span className="text-muted-foreground tabular-nums">{counts.unread}</span>
                  </>
                ),
                title: 'U',
              },
            ]}
            onChange={(show) => set({ show: show === 'unread' ? 'unread' : undefined })}
          />
          <FilterMenu
            groups={[
              {
                label: INBOX.kind,
                value: search.kind ?? ALL_KINDS,
                none: ALL_KINDS,
                options: [
                  { value: ALL_KINDS, label: INBOX.anyKind },
                  ...counts.kinds.map((k) => ({
                    value: k.kind,
                    label: kindLabel(k.kind),
                    count: k.count,
                  })),
                ],
                onChange: (kind) => set({ kind: kind === ALL_KINDS ? undefined : kind }),
              },
              {
                label: INBOX.severity,
                value: search.severity ?? 'any',
                none: 'any',
                options: [
                  { value: 'any', label: INBOX.severityAny },
                  { value: 'notice', label: INBOX.severityNotice },
                  { value: 'warning', label: INBOX.severityWarning },
                ],
                onChange: (severity) =>
                  set({
                    severity:
                      severity === 'notice' || severity === 'warning' ? severity : undefined,
                  }),
              },
            ]}
          />
          {unreadShown.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              aria-keyshortcuts="a"
              // On a phone it wraps under the filters: its icon on the page's edge.
              className="text-muted-foreground phone:-ml-2.5"
              onClick={readAll}
            >
              <MailOpen aria-hidden="true" />
              {INBOX.markAllRead}
            </Button>
          )}
        </div>
      )}

      {!data ? (
        <div
          role="status"
          aria-label={INBOX.loading}
          className="mt-6 grid gap-px overflow-hidden rounded-2xl"
        >
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 rounded-none" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyLine
          icon={Inbox}
          className="mt-4"
          action={
            filtered && all.length > 0 ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => set({ show: undefined, kind: undefined, severity: undefined })}
              >
                {INBOX.showAll}
              </Button>
            ) : undefined
          }
        >
          {filtered && all.length > 0
            ? INBOX.emptyFiltered
            : data?.nothingYet
              ? INBOX.nothingYet
              : INBOX.empty}
        </EmptyLine>
      ) : (
        <div
          className="mt-4 grid gap-6"
          data-page-list='[data-inbox-row][aria-expanded="true"]'
          {...INBOX_KEYS}
        >
          <SkipTarget />
          {days.map((day, i) => (
            <section key={day.day} aria-labelledby={`inbox-day-${day.day}`} className="grid gap-2">
              <h2 id={`inbox-day-${day.day}`} className="text-muted-foreground type-section">
                {day.title}
              </h2>
              <ul className="card divide-y overflow-hidden">
                {(lines[i] ?? []).map((line) =>
                  line.fold === null ? (
                    row(line.item)
                  ) : (
                    <FoldRow
                      key={line.fold}
                      line={line}
                      open={open.has(line.fold)}
                      onToggle={() => flip(line.fold)}
                      onDismiss={() =>
                        dismissThese(line.items, {
                          from: [line.fold, ...line.items.map((n) => n.id)],
                          what: INBOX.folded(kindLabel(line.kind), line.count),
                        })
                      }
                    >
                      {line.items.map(row)}
                    </FoldRow>
                  ),
                )}
              </ul>
            </section>
          ))}
        </div>
      )}
    </PageFrame>
  );
}
