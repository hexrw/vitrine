// The Inbox (docs/inbox.md): what happened that is worth knowing, newest first, by day, in the
// frame of a list and its detail (components/list-detail.tsx). One line is current: its text shows
// beside the list, or under its line in a narrow pane, or on a page of its own on a phone; j and k
// change it at once. Every action has a key (lib/keymap.ts, the inbox scope), a button in the
// detail and an entry in the line's menu, and runs one function here.

import { QUIET_BY_DEFAULT } from '@shared/inbox-kinds';
import type { InboxAct, InboxNotification, InboxRestore } from '@shared/types';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import {
  AlarmClock,
  BellOff,
  Check,
  Copy,
  Inbox,
  Mail,
  MailOpen,
  MessageSquareOff,
  PanelTopOpen,
  Play,
  SquareArrowOutUpRight,
  Undo2,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { inboxFindQuery, useDismiss, useMarkRead, useRestoreInbox } from '@/api/inbox';
import { usePatchSettings } from '@/api/mutations';
import { boardQuery, inboxQuery, settingsQuery } from '@/api/queries';
import { AppHeader } from '@/components/app-header';
import { BarBack } from '@/components/bar-back';
import { EmptyLine } from '@/components/empty-state';
import { GROUP_PAD } from '@/components/group-list';
import { ListDetail } from '@/components/list-detail';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { useShortcuts } from '@/features/shortcuts/registry';
import { copyText } from '@/features/terminal/clipboard';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { phoneNow, undoToastAt, usePhoneLayout } from '@/hooks/use-phone';
import { useSaveSetting } from '@/hooks/use-save-setting';
import type { FilterGroup } from '@/lib/filter-menu';
import { clockTime, stamp } from '@/lib/format';
import { INBOX, INBOX_PAGE, kindLabel } from '@/lib/glossary-inbox';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMOTE } from '@/lib/glossary-remote';
import {
  appPath,
  broughtBack,
  chooseKind,
  dismissedSince,
  filterInbox,
  foldQuiet,
  groupByDay,
  groupBySession,
  type InboxFind,
  type InboxLine,
  type InboxSearch,
  inboxCounts,
  inboxFind,
  type KindChoice,
  type KindLists,
  kindChoice,
  lineIds,
  nextView,
  READ_AFTER_MS,
  sessionOf,
  stepTo,
  UNDO_MS,
} from '@/lib/inbox';
import { actsOf, keyAct, teamOfNotice } from '@/lib/inbox-acts';
import {
  canDismiss,
  canMute,
  type InboxAction,
  type InboxPageAction,
  inboxMenu,
} from '@/lib/inbox-menu';
import { menuIn, pageShows } from '@/lib/modes';
import { titleText } from '@/lib/names';
import { focusAfter } from '@/lib/row-menu';
import { UNDO_TOAST_MS } from '@/lib/swipe';
import { cn } from '@/lib/utils';
import { BarActions, BarName, openFilters, SearchField, Views } from './inbox-bar';
import { type DetailActions, FoldDetail, NoticeDetail } from './inbox-detail';
import { InboxList, type LineActions, type ListGroup, type ListView } from './inbox-list';
import { useInboxActs } from './use-inbox-acts';

const ALL_KINDS = '*';
const GUIDE_PAGE = 'todo/the-inbox';
const WEEK_MS = 7 * 86_400_000;
const EVERY: InboxFind = { view: 'all', q: '' };

const lineOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(id)}"]`);

/** Whether the frame shows the detail beside the list now, under its line, or as a page. */
const placeNow = () =>
  document.querySelector('[data-list-detail]')?.getAttribute('data-list-detail') ?? null;

/** What the menu and the keys do; the detail's buttons are some of them. */
interface PageActions extends DetailActions, Pick<LineActions, 'pick'> {
  /** Its text shows, open already or not. */
  show: (id: string) => void;
  /** Keeps its kind quiet, or counts it again; absent where the server knows no quiet kinds. */
  quiet?: (n: InboxNotification) => void;
  isQuiet: (n: InboxNotification) => boolean;
  mute: (n: InboxNotification) => void;
  /** Mutes its session, or counts it again. */
  muteSession: (n: InboxNotification) => void;
  /** Whether its session is muted; undefined where it has none, or the server cannot mute one. */
  sessionMuted: (n: InboxNotification) => boolean | undefined;
}

/**
 * The Inbox's menu, for the line it opened on (a right-click, the menu key, Shift+F10, a long
 * press, the line's "more" button or its detail's): what its keys and buttons do, by the same names.
 */
function InboxRowMenu({
  menu,
  isOpen,
  actions,
}: {
  menu: RowMenuControl<InboxNotification>;
  /** Its text shows now, and choosing it again would close it. */
  isOpen: (n: InboxNotification) => boolean;
  actions: PageActions;
}) {
  const modes = useMode();
  const run = (n: InboxNotification, id: InboxAction) => {
    switch (id) {
      case 'run':
      case 'resume':
      case 'accept':
      case 'decline':
      case 'wake':
      case 'carryOn':
      case 'allow':
      case 'endTeam':
      case 'cancelRestart': {
        const act = actsOf(n).find((a) => a.act === id);
        // What is read before it is allowed: its text opens first, with the button.
        if (act?.act === 'accept' || (act?.act === 'allow' && !isOpen(n))) actions.show(n.id);
        else if (act) actions.act(n, act);
        return;
      }
      case 'open':
        actions.pick(n.id);
        return;
      case 'go':
        actions.go(n);
        return;
      case 'openTeam': {
        const team = teamOfNotice(n);
        if (team) actions.goTo(n, `/team/${encodeURIComponent(team)}`);
        return;
      }
      case 'read':
        actions.read(n, n.readAt === null);
        return;
      case 'dismiss':
        actions.dismiss(n);
        return;
      case 'restore':
        actions.restore(n);
        return;
      case 'copy':
        copyText([n.title, n.body].filter(Boolean).join('\n\n'), ROW_MENU.what.text);
        return;
      case 'quiet':
        actions.quiet?.(n);
        return;
      case 'mute':
        actions.mute(n);
        return;
      case 'muteSession':
        actions.muteSession(n);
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
              quiet: actions.quiet && actions.isQuiet(n),
              sessionMuted: actions.sessionMuted(n),
              away: isPairedDevice(),
            }),
            'inbox',
            modes.ctx,
          )}
          run={(id) => run(n, id)}
          icons={{
            run: Play,
            resume: Play,
            accept: Check,
            decline: X,
            wake: AlarmClock,
            carryOn: Play,
            endTeam: Undo2,
            cancelRestart: X,
            openTeam: Users,
            open: PanelTopOpen,
            go: SquareArrowOutUpRight,
            read: n.readAt ? Mail : MailOpen,
            dismiss: X,
            restore: Undo2,
            copy: Copy,
            quiet: VolumeX,
            mute: BellOff,
            muteSession: MessageSquareOff,
          }}
        />
      )}
    </RowMenu>
  );
}

/** The empty Inbox's way to what left it: how many the last week's were. */
function LatelyDismissed({ now, onShow }: { now: number; onShow: () => void }) {
  const found = useInfiniteQuery(inboxFindQuery({ view: 'dismissed', q: '' }));
  const list = found.data?.pages.flatMap((p) => p.notifications) ?? [];
  const n = dismissedSince(list, now - WEEK_MS);
  if (n === 0) return null;
  return (
    <p>
      {INBOX.dismissedLately(n, found.hasNextPage)}{' '}
      <Button variant="link" size="sm" className="h-auto p-0 text-link" onClick={onShow}>
        {INBOX.dismissedLink}
      </Button>
    </p>
  );
}

export function InboxPage() {
  useDocumentTitle(INBOX_PAGE);
  // The simple mode has no Everything, where unread sessions are listed (lib/modes.ts).
  const everything = pageShows('/everything', useMode().ctx);
  const now = useNow();
  const router = useRouter();
  const phone = usePhoneLayout();
  const search: InboxSearch = useSearch({ from: '/inbox' });
  const navigate = useNavigate({ from: '/inbox' });
  const { data } = useQuery(inboxQuery());
  const settings = useQuery(settingsQuery).data?.settings;
  const sessions = useQuery({ ...boardQuery, select: (board) => board.sessions }).data ?? [];
  const unreadSessions = sessions.filter((s) => s.unread && !s.archived).length;
  const titleOf = (id: string) => {
    const session = sessions.find((s) => s.id === id);
    return session ? titleText(session) : null;
  };
  const markRead = useMarkRead();
  const dismiss = useDismiss();
  const restore = useRestoreInbox();
  const patchSettings = usePatchSettings();
  const saveSetting = useSaveSetting();
  const menu = useRowMenu<InboxNotification>((a, b) => a.id === b.id);

  /** The line the person is on; the first one until they choose, except on a phone. */
  const [picked, setPicked] = useState<string | null>(search.open ?? null);
  /** Folded lines that stand open. */
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  /** In a narrow pane: whether the current line's detail stands open under it. */
  const [under, setUnder] = useState(false);
  /** The list the server cut goes on: the older ones are asked for. */
  const [older, setOlder] = useState(false);
  /** The search field stands in the bar. */
  const [searching, setSearching] = useState(search.q !== undefined);
  /** Read on this page while it is current: it keeps its place in the list until they move on. */
  const [stay, setStay] = useState<string | null>(null);
  /** The line they moved to with a key, which counts as read once it has shown for a moment. */
  const [moved, setMoved] = useState<string | null>(null);

  const base = data?.notifications ?? [];
  const counts = inboxCounts(filterInbox(base, { session: search.session }));
  const unread = base.filter((n) => n.readAt === null).length;
  // Dismissed ones, words, and what follows a list that was cut are asked for on their own.
  const find = inboxFind(search);
  const cut = data?.more ? (base.at(-1)?.latestAt ?? null) : null;
  const asked: InboxFind | null =
    find ??
    (older && cut !== null ? { view: 'all', q: '', session: search.session, before: cut } : null);
  const found = useInfiniteQuery({
    ...inboxFindQuery(asked ?? EVERY),
    enabled: asked !== null,
    placeholderData: find ? keepPreviousData : undefined,
  });
  const pages = asked === null ? [] : (found.data?.pages ?? []).flatMap((p) => p.notifications);
  const all = find ? pages : [...base, ...pages];
  /** Every one not dismissed that is known here, whatever is searched. */
  const kept = find ? base : all;
  const more = asked === null ? cut !== null : found.hasNextPage || found.isPending;
  const showMore = () => {
    if (asked === null) setOlder(true);
    else void found.fetchNextPage();
  };
  const listedKinds = find ? inboxCounts(all).kinds : counts.kinds;
  const shown = filterInbox(all, search, stay);
  const quiet = settings?.inboxQuiet ?? QUIET_BY_DEFAULT;
  const linesOf = (key: string, items: readonly InboxNotification[]) =>
    // One kind chosen in Filters, or something searched: every notice of it, none folded.
    foldQuiet(key, items, search.kind || find ? [] : quiet, stay);
  const groups: ListGroup[] =
    search.group === 'session'
      ? groupBySession(shown, titleOf).map(({ sessionId, title, items }) => {
          const name = sessionId === null ? INBOX.ofNoSession : (title ?? INBOX.untitled);
          return {
            key: sessionId ?? 'none',
            title: name,
            count: items.length,
            lines: linesOf(sessionId ?? 'none', items),
            onDismiss: search.show === 'dismissed' ? undefined : () => dismissGroup(items, name),
          };
        })
      : groupByDay(shown, now).map(({ day, title, items }) => ({
          key: day,
          title,
          count: items.length,
          lines: linesOf(day, items),
        }));
  const lines = groups.flatMap((g) => g.lines);
  const ids = lineIds(lines, folds);
  const current =
    picked !== null && ids.includes(picked) ? picked : phone ? null : (ids[0] ?? null);
  const readCount = kept.filter((n) => n.readAt !== null).length;
  const unreadShown = shown.filter((n) => n.readAt === null);
  const byId = (id: string | null) => all.find((n) => n.id === id) ?? base.find((n) => n.id === id);
  const foldOf = (id: string | null) =>
    lines.find((l): l is Extract<InboxLine, { fold: string }> => l.fold !== null && l.fold === id);
  // On a phone the notice is a page of its own, in the address, so Back leads to the list.
  const page = phone ? (search.open ?? null) : null;
  const pushed = useRef(false);

  const set = (patch: Partial<InboxSearch>) =>
    void navigate({
      search: (prev) => {
        const next = { ...prev, ...patch };
        return {
          show: next.show || undefined,
          q: next.q || undefined,
          kind: next.kind || undefined,
          severity: next.severity || undefined,
          session: next.session || undefined,
          group: next.group || undefined,
        };
      },
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  // A kind filter on a kind no longer listed shows everything again.
  useEffect(() => {
    if (data && !find && search.kind && !counts.kinds.some((k) => k.kind === search.kind)) {
      set({ kind: undefined });
    }
  });

  // The page's own focus moves choose no line to read; the person's arrows do.
  const placing = useRef(false);
  /** Focuses a line once it is drawn, and brings it into view. */
  const focusLine = (id: string | null) =>
    requestAnimationFrame(() => {
      const line = id ? lineOf(id) : null;
      if (!line) return;
      placing.current = true;
      line.focus({ preventScroll: true });
      placing.current = false;
      line.scrollIntoView({ block: 'nearest' });
    });
  const moveTo = (id: string) => {
    if (id === current) return;
    setPicked(id);
    setStay(null);
    setMoved(id);
  };

  // Back on a phone, by its button or a gesture: on the line it came from.
  const wasPage = useRef(page);
  useEffect(() => {
    if (wasPage.current !== null && page === null) focusLine(current);
    wasPage.current = page;
  });
  const back = () => {
    if (pushed.current) router.history.back();
    else set({});
    pushed.current = false;
  };

  const failed = (error: Error) => toastFailure(INBOX.failed, error);
  const read = (n: InboxNotification, makeRead: boolean) => {
    setMoved(null);
    if (n.id === current) setStay(makeRead ? n.id : null);
    markRead.mutate({ ids: [n.id], read: makeRead }, { onError: failed });
  };
  const readShown = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    readShown.current = (id) => {
      const n = byId(id);
      if (n?.readAt === null) read(n, true);
    };
  });
  useEffect(() => {
    if (moved === null || moved !== current) return;
    const timer = window.setTimeout(() => {
      if (placeNow() === 'beside' || (placeNow() === 'under' && under)) readShown.current(moved);
    }, READ_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [moved, current, under]);

  /** What `z` undoes: the last change, while its toast shows. */
  const lastUndo = useRef<(() => void) | null>(null);
  const said = (title: string, undo: (() => void) | null, description?: string) => {
    const run = undo
      ? () => {
          lastUndo.current = null;
          toast.dismiss('inbox');
          undo();
        }
      : null;
    const over = () => {
      if (lastUndo.current === run) lastUndo.current = null;
    };
    lastUndo.current = run;
    toast.success(title, {
      id: 'inbox',
      ...undoToastAt(),
      description,
      ...(run
        ? {
            duration: phoneNow() ? UNDO_TOAST_MS : UNDO_MS,
            action: { label: INBOX.undo, onClick: run },
            onDismiss: over,
            onAutoClose: over,
          }
        : {}),
    });
  };
  /** A line in the toasts' place that offers nothing: what the last one undid is no longer offered. */
  const tell = (words: string) => {
    lastUndo.current = null;
    toast(words, { id: 'inbox', ...undoToastAt() });
  };
  /** Their marks put back as they were, read or not, and the first of them current again. */
  const putBack = (gone: readonly InboxNotification[], pickFirst = true) => {
    if (pickFirst) setPicked(gone[0]?.id ?? null);
    restore.mutate(
      gone.map((n) => ({ id: n.id, readAt: n.readAt, dismissedAt: null })),
      { onError: (error) => toastFailure(INBOX.restoreFailed, error) },
    );
  };

  /** Dismisses these with Undo in the toast; when the current line is among them, the next is. */
  const dismissThese = (
    gone: readonly InboxNotification[],
    { from, title, what }: { from: readonly string[]; title: string; what?: string },
  ) => {
    const after = focusAfter(ids, from);
    const onLine = from.some((id) => lineOf(id)?.parentElement?.contains(document.activeElement));
    dismiss.mutate(
      gone.map((n) => n.id),
      { onError: failed, onSuccess: () => said(title, () => putBack(gone), what) },
    );
    // A phone's page may show one the filters no longer list.
    if (from.includes(page ?? current ?? '')) {
      setPicked(after);
      setStay(null);
      setMoved(after);
      if (page !== null) back();
      else focusLine(after);
    } else if (onLine) focusLine(after);
  };

  const goTo = (n: InboxNotification, path: string) => {
    if (n.readAt === null) read(n, true);
    void router.history.push(path);
  };
  const dismissOne = (n: InboxNotification) => {
    if (!canDismiss(n.kind, isPairedDevice())) {
      tell(REMOTE.dismissOnMac);
      return;
    }
    dismissThese([n], { from: [n.id], title: INBOX.dismissed, what: n.title });
  };
  /** A dismissed one back in the Inbox as it was, unread if it was; Undo dismisses it again. */
  const bringBack = (n: InboxNotification) => {
    const mark = (back: InboxRestore['marks'][number], onSuccess?: () => void) =>
      restore.mutate([back], {
        onSuccess,
        onError: (error) => toastFailure(INBOX.restoreFailed, error),
      });
    const before = { id: n.id, readAt: n.readAt, dismissedAt: n.dismissedAt ?? null };
    mark(broughtBack(n), () => said(INBOX.broughtBack, () => mark(before), n.title));
    if (find?.view !== 'dismissed' || n.id !== (page ?? current)) return;
    const after = focusAfter(ids, [n.id]);
    setPicked(after);
    if (page !== null) back();
    else focusLine(after);
  };
  /** A session's all at once; those only this computer clears stay on a paired device. */
  const dismissGroup = (items: readonly InboxNotification[], name: string) => {
    const gone = items.filter((n) => !n.dismissedAt && canDismiss(n.kind, isPairedDevice()));
    if (gone.length === 0) return;
    const folded = lines.flatMap((l) =>
      l.fold !== null && l.items.every((n) => gone.includes(n)) ? [l.fold] : [],
    );
    dismissThese(gone, {
      from: [...folded, ...gone.map((n) => n.id)],
      title: INBOX.dismissedThese(gone.length),
      what: name,
    });
  };
  const dismissFold: LineActions['dismissFold'] = (line) =>
    dismissThese(line.items, {
      from: [line.fold, ...line.items.map((n) => n.id)],
      title: INBOX.dismissedQuiet(line.items.length),
    });
  /** A press on a line, or Enter: its text shows and it is read; a folded line opens or closes. */
  const pick = (id: string) => {
    const place = placeNow();
    setMoved(null);
    if (foldOf(id)) {
      setPicked(id);
      setStay(null);
      setFolds((old) => {
        const next = new Set(old);
        if (!next.delete(id)) next.add(id);
        return next;
      });
      return;
    }
    if (place === 'under' && id === current && under) {
      setUnder(false);
      return;
    }
    setUnder(place === 'under');
    setPicked(id);
    const n = byId(id);
    if (n?.readAt === null) {
      setStay(id);
      markRead.mutate({ ids: [id], read: true }, { onError: failed });
    } else if (id !== current) setStay(null);
    if (place === 'page') {
      pushed.current = true;
      void navigate({
        search: (prev) => ({ ...prev, open: id }),
        resetScroll: false,
        viewTransition: false,
      });
    }
  };
  /** As a press on its line, but one that shows already stays open. */
  const show = (id: string) => {
    const shows = id === current && (page !== null || (placeNow() === 'under' && under));
    if (!shows) pick(id);
    focusLine(id);
  };
  const acts = useInboxActs({
    said,
    read: (n) => {
      if (n.readAt === null) read(n, true);
    },
  });
  const doAct = (n: InboxNotification, act: InboxAct) => void acts.run(n, act);
  const kinds: KindLists = { inboxMuted: settings?.inboxMuted ?? [], inboxQuiet: [...quiet] };
  /** Both lists in one change, so a kind is never in both; Undo puts them back. */
  const setKind = (kind: string, choice: KindChoice, title: string, hint: string) => {
    if (!settings) return;
    // A server that knows no quiet kinds is sent the one list it has.
    const known = ({ inboxMuted, inboxQuiet }: KindLists) =>
      settings.inboxQuiet ? { inboxMuted, inboxQuiet } : { inboxMuted };
    patchSettings.mutate(known(chooseKind(kind, choice, kinds)), {
      onError: failed,
      onSuccess: () => said(title, () => saveSetting(known(kinds)), hint),
    });
  };
  const keepQuiet = (n: InboxNotification) => {
    if (!canMute(n.kind)) return;
    const label = kindLabel(n.kind);
    if (kindChoice(n.kind, kinds) === 'quiet') {
      setKind(n.kind, 'counted', INBOX.madeLoud(label), INBOX.loudHint);
    } else setKind(n.kind, 'quiet', INBOX.madeQuiet(label), INBOX.quietHint);
  };
  const mutedSessions = settings?.inboxMutedSessions;
  const muteSession = (n: InboxNotification) => {
    const id = sessionOf(n);
    if (!id || !mutedSessions) return;
    const muted = mutedSessions.includes(id);
    patchSettings.mutate(
      {
        inboxMutedSessions: muted ? mutedSessions.filter((s) => s !== id) : [...mutedSessions, id],
      },
      {
        onError: failed,
        onSuccess: () =>
          said(
            muted ? INBOX.unmutedSession : INBOX.mutedSession,
            () => saveSetting({ inboxMutedSessions: mutedSessions }),
            muted ? INBOX.unmuteSessionHint : INBOX.muteSessionHint,
          ),
      },
    );
  };
  const actions: PageActions = {
    pick,
    show,
    act: doAct,
    acting: acts.busy,
    go: (n) => {
      const path = appPath(n.about?.path);
      if (path) goTo(n, path);
    },
    goTo,
    read,
    dismiss: dismissOne,
    restore: bringBack,
    muteSession,
    sessionMuted: (n) => {
      const id = sessionOf(n);
      return id && mutedSessions ? mutedSessions.includes(id) : undefined;
    },
    isQuiet: (n) => kindChoice(n.kind, kinds) === 'quiet',
    quiet: settings?.inboxQuiet && keepQuiet,
    mute: (n) => {
      if (!canMute(n.kind) || kinds.inboxMuted.includes(n.kind)) return;
      setKind(n.kind, 'off', INBOX.muted(kindLabel(n.kind)), INBOX.muteHint);
    },
  };

  const dismissRead = () => {
    if (readCount === 0) {
      tell(INBOX.nothingRead);
      return;
    }
    // Those the server leaves on a paired device are not brought back either.
    const gone = kept.filter((n) => n.readAt !== null && canDismiss(n.kind, isPairedDevice()));
    dismiss.mutate(null, {
      onError: failed,
      onSuccess: ({ changed }) => said(INBOX.dismissedMany(changed), () => putBack(gone)),
    });
  };
  /** Marks read every unread notice the filters list, with Undo in the toast. */
  const readAll = () => {
    const fresh = unreadShown;
    if (fresh.length === 0) {
      tell(INBOX.nothingUnread);
      return;
    }
    setMoved(null);
    markRead.mutate(
      { ids: fresh.map((n) => n.id), read: true },
      {
        onError: failed,
        onSuccess: () => said(INBOX.readMany(fresh.length), () => putBack(fresh, false)),
      },
    );
  };
  const runPage = (id: InboxPageAction) => {
    switch (id) {
      case 'readAll':
        readAll();
        return;
      case 'dismissRead':
        dismissRead();
        return;
      case 'unreadSessions':
        void navigate({ to: '/everything', search: { unread: true } });
        return;
      case 'kinds':
        void navigate({ to: '/settings', search: { q: 'inbox' } });
        return;
      case 'about':
        void navigate({ to: '/guide', search: { page: GUIDE_PAGE } });
        return;
    }
  };

  // The keys act on the current line, wherever the focus is.
  const withLine = (fn: (n: InboxNotification) => void) => () => {
    const n = byId(current);
    if (!n) return false;
    fn(n);
  };
  const step = (by: number, event: KeyboardEvent) => {
    // The arrows scroll the text while it has the focus.
    const inText = document.activeElement?.closest('[data-inbox-detail]');
    if (inText && event.key.startsWith('Arrow')) return false;
    const to = stepTo(ids, current, by);
    if (to === null) return false;
    moveTo(to);
    focusLine(to);
  };
  const openSearch = () => {
    setSearching(true);
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>('[data-inbox-search]')?.focus(),
    );
  };
  const leaveSearch = () => {
    setSearching(false);
    if (search.q) set({ q: undefined });
    focusLine(current);
  };
  const view = search.show ?? 'all';
  const setView = (to: typeof view | 'all') => set({ show: to === 'all' ? undefined : to });
  useShortcuts('inbox', {
    'inbox.next': (event) => step(1, event),
    'inbox.prev': (event) => step(-1, event),
    // On a control that has the focus, a line's own button among them, Enter is the control's.
    'inbox.open': () => {
      if (current === null || document.activeElement?.closest('a, button, [tabindex="0"]')) {
        return false;
      }
      pick(current);
    },
    'inbox.go': withLine(actions.go),
    // Only what is on screen: in a narrow pane the line's text stands open first.
    'inbox.act': () => {
      const n = byId(current);
      const act = n && keyAct(n);
      if (!act || (placeNow() === 'under' && !under)) return false;
      doAct(n, act);
    },
    'inbox.read': withLine((n) => {
      if (!n.dismissedAt) read(n, n.readAt === null);
    }),
    'inbox.dismiss': () => {
      const fold = foldOf(current);
      if (fold) return dismissFold(fold);
      return withLine((n) => (n.dismissedAt ? bringBack(n) : dismissOne(n)))();
    },
    'inbox.dismissRead': dismissRead,
    'inbox.readAll': readAll,
    'inbox.quiet': withLine((n) => actions.quiet?.(n)),
    'inbox.mute': withLine(actions.mute),
    'inbox.muteSession': withLine(actions.muteSession),
    'inbox.unread': () => setView(view === 'unread' ? 'all' : 'unread'),
    'inbox.view': () => setView(nextView(view)),
    'inbox.search': openSearch,
    'inbox.filters': openFilters,
    'inbox.menu': withLine((n) => {
      const more = lineOf(n.id)?.parentElement?.querySelector<HTMLElement>('[data-row-more]');
      if (more) menu.openAt(n, more, 'button');
    }),
    'inbox.undo': () => {
      if (!lastUndo.current) return false;
      lastUndo.current();
    },
  });

  const filterGroups: FilterGroup[] = [
    {
      label: INBOX.kind,
      value: search.kind ?? ALL_KINDS,
      none: ALL_KINDS,
      options: [
        { value: ALL_KINDS, label: INBOX.anyKind },
        ...listedKinds.map((k) => ({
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
          severity: severity === 'notice' || severity === 'warning' ? severity : undefined,
        }),
    },
  ];

  filterGroups.push({
    label: INBOX.group,
    value: search.group ?? 'day',
    none: 'day',
    options: [
      { value: 'day', label: INBOX.byDay },
      { value: 'session', label: INBOX.bySession },
    ],
    onChange: (group) => set({ group: group === 'session' ? group : undefined }),
  });

  /** The detail of the line `id`, a notice's or a folded line's. */
  const detailOf = (id: string | null, inline: boolean): ReactNode => {
    const fold = foldOf(id);
    if (fold) {
      return (
        <FoldDetail
          line={fold}
          open={folds.has(fold.fold)}
          inline={inline}
          onShow={() => pick(fold.fold)}
          onDismiss={() => dismissFold(fold)}
        />
      );
    }
    const n = byId(id);
    return (
      n && <NoticeDetail key={n.id} n={n} now={now} inline={inline} actions={actions} menu={menu} />
    );
  };

  const views = (className: string) => (
    <Views
      view={view}
      counts={{ all: counts.all, unread: counts.unread, dismissed: null }}
      onChange={setView}
      className={className}
    />
  );
  const filtered = !!(search.show || search.kind || search.severity || search.session || find);
  /** Which session's alone, and the way out of it. */
  const only = search.session && (
    <p data-inbox-only="" className="flex min-h-7 min-w-0 items-center gap-2 px-2 pt-1 text-xs">
      <span className="min-w-0 truncate">
        {INBOX.onlySession(titleOf(search.session) ?? INBOX.untitled)}
      </span>
      <Button
        variant="link"
        size="xs"
        className="shrink-0 px-0 text-link"
        onClick={() => set({ session: undefined })}
      >
        {INBOX.everySession}
      </Button>
    </p>
  );
  // While nothing ever came there is nothing to look through.
  const tools = data !== undefined && !data.nothingYet;
  const opened = byId(page);

  const listOf = (inline: boolean): ReactNode => {
    const listView: ListView = {
      current,
      inline,
      under: inline && under ? detailOf(current, true) : null,
      when: search.group === 'session' ? (at) => stamp(at, now) : clockTime,
      actions: {
        pick,
        look: (id) => {
          if (!placing.current) moveTo(id);
        },
        dismiss: dismissOne,
        restore: bringBack,
        dismissFold,
      },
      menu,
      among: find?.view === 'any',
    };
    return (
      <div
        className={cn(
          'bg-(--group-ground) min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden',
          GROUP_PAD,
        )}
      >
        {tools && views('hidden h-9 items-center @max-[36rem]/pane:flex phone:h-12')}
        {only}
        <InboxList groups={groups} open={folds} view={listView}>
          {more && (
            <Button
              variant="outline"
              size="sm"
              className="mt-3 ml-(--group-heading-pad) pointer-coarse:h-11"
              disabled={found.isFetching}
              onClick={showMore}
            >
              {INBOX.showMore}
            </Button>
          )}
        </InboxList>
      </div>
    );
  };

  const keepDays = settings?.inboxKeepDays ?? 30;
  const nothing = found.isError
    ? INBOX.findFailed
    : find?.q
      ? INBOX.emptyFound(find.q)
      : find
        ? INBOX.emptyDismissed(keepDays)
        : filtered && base.length > 0
          ? INBOX.emptyFiltered
          : data?.nothingYet
            ? INBOX.nothingYet
            : INBOX.empty;
  /** No line to show: what the page is for, or the way out of what hides them. */
  const none = (
    <div className="bg-(--group-ground) min-w-0 flex-1 px-3 py-2 phone:px-4">
      {tools && views('hidden h-9 items-center @max-[36rem]/pane:flex phone:h-12')}
      {only}
      <EmptyLine
        icon={Inbox}
        action={
          filtered && (find || base.length > 0) ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearching(false);
                set({
                  show: undefined,
                  q: undefined,
                  kind: undefined,
                  severity: undefined,
                  session: undefined,
                });
              }}
            >
              {INBOX.showAll}
            </Button>
          ) : undefined
        }
      >
        {nothing}
      </EmptyLine>
      {!find && base.length === 0 && (
        <div className="grid max-w-[70ch] gap-2 px-1 text-muted-foreground">
          {tools && <LatelyDismissed now={now} onShow={() => setView('dismissed')} />}
          <p>
            {INBOX.intro} {INBOX.kept(keepDays)}
          </p>
          {unreadSessions > 0 && everything && (
            <p>
              {INBOX.unreadSessions(unreadSessions)}.{' '}
              <Link to="/everything" search={{ unread: true }} data-touch="" className="text-link">
                {INBOX.unreadSessionsLink}
              </Link>
            </p>
          )}
        </div>
      )}
    </div>
  );

  return (
    // On a phone the bar at the bottom takes its part of the height (--phone-bar, app.css).
    <div className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]">
      {page !== null ? (
        <AppHeader
          actions={
            opened && (
              <MoreButton
                name={opened.title}
                expanded={menu.isOpenFor(opened)}
                onOpen={(button) => menu.openAt(opened, button, 'button')}
                className="size-11"
              />
            )
          }
        >
          <BarBack name={INBOX_PAGE} onBack={back} />
          <BarName unread={0} under />
        </AppHeader>
      ) : (
        <AppHeader
          actions={
            tools && (
              <BarActions
                groups={filterGroups}
                unread={unreadShown.length}
                read={readCount}
                sessions={everything ? unreadSessions : 0}
                onSearch={searching ? undefined : openSearch}
                run={runPage}
              />
            )
          }
        >
          <BarName
            unread={unread}
            search={
              searching ? (
                <SearchField
                  q={search.q ?? ''}
                  onChange={(q) => set({ q: q || undefined })}
                  onLines={() => focusLine(current)}
                  onLeave={leaveSearch}
                />
              ) : undefined
            }
          >
            {tools && views('ml-1 @max-[36rem]/pane:hidden')}
          </BarName>
        </AppHeader>
      )}
      <InboxRowMenu
        menu={menu}
        isOpen={(n) => under && n.id === current && placeNow() === 'under'}
        actions={actions}
      />
      <div id="main" tabIndex={-1} className="@container/pane flex min-h-0 flex-1 outline-none">
        {(find ? found.isPending : !data) ? (
          <div
            role="status"
            aria-label={find ? INBOX.finding : INBOX.loading}
            className="bg-(--group-ground) grid flex-1 content-start gap-(--session-gap) p-2 phone:px-3"
          >
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-(--group-two-h) rounded-(--list-radius)" />
            ))}
          </div>
        ) : shown.length === 0 && page === null ? (
          none
        ) : (
          <ListDetail
            list={listOf}
            detail={
              page === null
                ? detailOf(current, false)
                : (detailOf(page, false) ?? (
                    <p className="p-4 text-muted-foreground">{INBOX.notHere}</p>
                  ))
            }
            open={page !== null}
            keep="vitrine.inbox.listWidth"
            under
          />
        )}
      </div>
    </div>
  );
}
