// The Sessions page (`/sessions`): the Claude Code sessions Vitrine runs itself on the left,
// grouped, filtered and ordered as the owner chose (remembered in this browser, under the keys it
// had as the Terminals page), the chosen one's terminal filling the rest. The split between them
// drags (or moves with the arrow keys), its width remembered; a double click puts it back; the
// list folds away for the pane's room (L, the bar's button) and comes back the same way. On a
// phone, one at a time: the list, then the terminal. Only the terminal on screen holds a
// connection. Opening a sleeping session wakes it (use-wake-on-open.ts); Done archives the open
// session or the rows chosen, after the Done dialog's look at what they leave open.
import { settingOf } from '@shared/settings-registry';
import type { AutoAcceptVia, HostedSession } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  Activity as ActivityIcon,
  Archive,
  ArrowDownToLine,
  Ellipsis,
  MessageSquareCode,
  Minimize2,
  Play,
  Plus,
  RotateCw,
  Search,
  SearchX,
  ServerOff,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { answersQuery, useSendAnswer } from '@/api/answers';
import { interruptSession, setAutoAccept } from '@/api/chat';
import { ApiError } from '@/api/client';
import {
  HOSTED_KEY,
  herdrStatusQuery,
  hostedSessionsQuery,
  patchList,
  repliesQuery,
  useHostedAction,
  useRemoveHosted,
  useRenameHosted,
  useReorderHosted,
} from '@/api/hosted';
import {
  useArchiveHosted,
  useCancelSelfControl,
  useCompactHosted,
  useContinueHosted,
  useKeepAwake,
  useLimitCarryOn,
  useOpenHosted,
  useWakeUpAction,
} from '@/api/lifecycle';
import { usePatchSettings } from '@/api/mutations';
import { doingFrom, useNowData, useRunningPoller } from '@/api/now';
import { boardQuery, settingsQuery, todoQuery } from '@/api/queries';
import { switchBacking } from '@/api/sdk';
import { useGroupWrites } from '@/api/session-groups';
import { slotQuery } from '@/api/slot';
import { AppHeader, HeaderToggle, useSwitcherShown } from '@/components/app-header';
import { BarBack } from '@/components/bar-back';
import { BrowserBadge } from '@/components/browser-badge';
import { CacheMark } from '@/components/cache-mark';
import { claimList, useColumnSlot } from '@/components/column-slot';
import { CopyButton } from '@/components/copy-button';
import { EmptyState, Phrase } from '@/components/empty-state';
import { HeavyMark } from '@/components/heavy-mark';
import { IconMark } from '@/components/icon-mark';
import { KindMark } from '@/components/kind-mark';
import { oneTabStop } from '@/components/one-tab-stop';
import { SheetEntries, SheetMenu } from '@/components/sheet-menu';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSidebar } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AnswersMark, sendWaitingNow } from '@/features/answers/waiting-answers';
import { onBranched } from '@/features/branch/branch-store';
import { AutoAcceptMark } from '@/features/chat/auto-accept-mark';
import { PaneSwitch, type PaneView, usePaneView } from '@/features/chat/pane-switch';
import { SdkPanel } from '@/features/chat/sdk-panel';
import { useComputerRows } from '@/features/computers/use-computer-rows';
import { PartBoundary } from '@/features/errors/error-host';
import { toastFailure } from '@/features/errors/toast-failure';
import { IconPickerHost } from '@/features/icons/picker-host';
import { NoticeStrip } from '@/features/inbox/notice-strip';
import { isPairedDevice } from '@/features/remote/caller';
import { press } from '@/features/shortcuts/line-menu';
import { dialogOpen, useShortcuts } from '@/features/shortcuts/registry';
import { SessionSwitcher, type SwitcherCurrent } from '@/features/switcher/session-switcher';
import { HeavyNotice } from '@/features/usage/heavy-notice';
import { keptScroll } from '@/hooks/kept-scroll';
import { useDocumentTitle, usePageWaiting } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useStored } from '@/hooks/use-stored';
import { loadChatView, loadHomePane } from '@/lazy';
import { canChange } from '@/lib/answers';
import { listView } from '@/lib/column';
import { computerGroups } from '@/lib/computer-rows';
import { filterNow, listRows, passesComputer } from '@/lib/computers';
import { computerGroup } from '@/lib/filter-menu';
import { EVERYTHING, PHONE, REMOVE_FOR_GOOD, SESSIONS_PAGE } from '@/lib/glossary';
import { PANEL } from '@/lib/glossary-activity';
import { BOX, CHAT } from '@/lib/glossary-chat';
import { ERRORS } from '@/lib/glossary-errors';
import {
  AUTO,
  COMPACT_NOW,
  COPY,
  GROUPS,
  LIFECYCLE,
  NO_CLAUDE,
  RUNS_IN,
  SELF_CONTROL,
  TERMINAL,
  WAKE_UP,
} from '@/lib/glossary-terminal';
import { ANSWER } from '@/lib/glossary-todo';
import { homeShows, needsCards } from '@/lib/home';
import {
  askingCount,
  automaticTitle,
  hostedLook,
  hostedTitle,
  sawSession,
  sawSessions,
  shortName,
  shortPath,
  stoppable,
  UNDO_TOAST_MS,
  waitingWords,
} from '@/lib/hosted';
import { switchRefusal } from '@/lib/kind-switch';
import {
  chooseRows,
  chosenShown,
  isArchived,
  keepAwakeMark,
  type LifecycleLimits,
  restartWords,
} from '@/lib/lifecycle';
import { pageShows, partShows } from '@/lib/modes';
import type { NewSessionSeed } from '@/lib/new-session';
import { removalTargets } from '@/lib/remove-for-good';
import { type CopyFormat, plainText } from '@/lib/reply-pieces';
import { takeFocus } from '@/lib/return-focus';
import { focusAfter } from '@/lib/row-menu';
import { sessionCan } from '@/lib/session-can';
import { groupChoices, innerKey, keysAround, moveGroup, newGroupName } from '@/lib/session-groups';
import { kindOffer, noTerminal, paneOf, removeWords } from '@/lib/session-kind';
import { LIST_VIEW_KEY, listShown } from '@/lib/session-switcher';
import { type SessionView, viewEntries } from '@/lib/session-views';
import { slotRole } from '@/lib/slot';
import { hasTeamHeadings, teamChoices, teamFilter, teamOfKey, teamSeed } from '@/lib/team';
import {
  barState,
  DEFAULT_VIEW,
  groupKeyOf,
  hasFilters,
  type ListDefaults,
  type TerminalView as ListView,
  NO_FILTERS,
  nextNeedingYou,
  noneShown,
  parseView,
  projectKey,
  projectLabel,
  rowPlace,
  sleepFacts,
  sortSessions,
  stateOf,
  stepFrom,
  ticketTitles,
  viewWord,
  visibleIds,
} from '@/lib/terminal-list';
import {
  type ThreadView,
  threadIds,
  toggleThread,
  unfoldAround,
  withBranches,
} from '@/lib/threads';
import { cn } from '@/lib/utils';
import { nextWakeUp, wokenWords } from '@/lib/wake-ups';
import { PausedAll } from '../long/paused-all';
import { usePauseAll } from '../long/use-pause';
import { RemoveForGoodDialog } from '../session/remove-for-good-dialog';
import { Keys, onMac } from '../shortcuts/keys-view';
import { askTeam } from '../team/team-store';
import { useTeamActions } from '../team/use-team-actions';
import { ACTIVITY_KEY, ActivityDock, DOCK_WIDTH, TERMINAL_MIN, useWidth } from './activity-dock';
import { putOnClipboard } from './clipboard';
import { ColdNotice } from './cold-notice';
import { CompactDialog } from './compact-dialog';
import { ComputerGroup } from './computer-group';
import { ContextMeter } from './context-meter';
import { CopyPanel } from './copy-panel';
import { DoneDialog } from './done-dialog';
import { HerdrDialog } from './herdr-dialog';
import { KeepAwakeMark } from './keep-awake-mark';
import { ListControls } from './list-controls';
import { NewSessionDialog } from './new-session-dialog';
import { usePhoneFit } from './phone-fit-store';
import { RenameField } from './rename-field';
import { SdkControls } from './sdk-controls';
import { SelfControlLine } from './self-control-mark';
import { type GroupActions, rowLink, SessionList, type SessionListActions } from './session-list';
import { BarMenuEntries, OfferSessionActions } from './session-menu';
import { StateMark } from './state-mark';
import { StateMarks } from './state-marks';
import { TeamMark, TeamSheet } from './team-mark';
import { TerminalView, type TerminalViewHandle } from './terminal-view';
import { ThreadEntries, ThreadMark } from './thread-mark';
import { useArrivalFocus } from './use-arrival-focus';
import { useSeen } from './use-seen';
import { useWakeOnOpen } from './use-wake-on-open';
import { WakeUpMark } from './wake-up-mark';

/** The session's chat view (features/chat/), loaded the first time it shows. */
const ChatView = lazy(loadChatView);
/** What needs the owner and what is new, while no session is open (home-pane.tsx). */
const HomePane = lazy(loadHomePane);

/** Where the list and the terminal sit side by side (Tailwind's md). */
const WIDE = '(min-width: 48rem)';
/** On a phone a session takes the list's place: Back finds the list where it was left. */
const PHONE_LIST = keptScroll('sessions');
/** A link inside a sentence. */
const INLINE_LINK =
  'rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

/** The bar is one Tab stop: ← → Home End move between its buttons, Tab leaves it. */
const BAR_KEYS = oneTabStop({
  items: 'button:not([disabled]), a[href], [tabindex="0"]',
  axis: 'horizontal',
  remember: true,
});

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

/** The window's title and its count of what waits, while the Sessions page shows. */
function PageTitle({ title, waiting }: { title: string; waiting: number | null }): null {
  useDocumentTitle(title);
  usePageWaiting(waiting);
  return null;
}

export function TerminalsPage({
  id,
  openNew,
  pane = null,
  listOnly = false,
}: {
  id: string | null;
  /** Open the new session dialog with this (the address's ?new and what came with it). */
  openNew: NewSessionSeed | null;
  /** Show this view of the open session (the address's ?pane, from a chat elsewhere). */
  pane?: PaneView | null;
  /**
   * Only the list, in the app's column, on another page (features/terminal/sessions-host.tsx):
   * no pane, no page keys, no window title; a row opens its session on the Sessions page.
   */
  listOnly?: boolean;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  // The list draws in the app's column (components/column-slot.ts): this page's while it shows.
  useLayoutEffect(() => (listOnly ? undefined : claimList()), [listOnly]);
  const columnSlot = useColumnSlot();
  const sidebar = useSidebar();
  // The header's session switcher, which the bar's title is while the column's list is out of sight.
  const switcherInBar = useSwitcherShown();
  const list = useQuery(hostedSessionsQuery);
  const sessions = list.data?.sessions ?? [];
  const daemon = list.data?.daemon ?? true;
  // The linked computers' sessions, asked for once this computer's own stand.
  const others = useComputerRows(list.data !== undefined);
  const linked = others.rows;
  const known = id ? sessions.find((s) => s.id === id) : undefined;
  useEffect(() => sawSessions(sessions.map((s) => s.id)), [sessions]);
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
  // The bar's menu, open for the session it was opened on (its id): a session opened meanwhile
  // (Back, a link) closes it, so it never acts on a session it was not opened for.
  const [barMenu, setBarMenu] = useState<string | null>(null);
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
  const herdr = useQuery({ ...herdrStatusQuery, enabled: list.data?.sessions.length === 0 });
  const [removing, setRemoving] = useState<HostedSession | null>(null);
  const [full, setFull] = useState(false);
  const [focused, setFocused] = useState(false);
  const [focusOnAttach, setFocusOnAttach] = useState(true);
  const terminal = useRef<TerminalViewHandle>(null);
  const mac = onMac();
  // The Activity panel: beside the terminal, open or closed as the owner left it (this browser);
  // as a sheet where there is no room, closed until asked for, so it never covers a terminal
  // just opened.
  const [activityOpen, setActivityOpen] = useStored(
    ACTIVITY_KEY,
    (raw) => raw === '1',
    (on) => (on ? '1' : '0'),
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  // Find in the conversation, asked for from the bar, a menu or S: a new number each time.
  const [findAsk, setFindAsk] = useState(0);

  // Copying what Claude wrote: its latest replies, kept fresh while the session shows (every
  // change event marks them stale; Claude's status changing reads them again at once, and once
  // more a moment later, for a reply written just after the status), the Copy panel, and how a
  // selection copies (remembered in this browser).
  // A session being removed is not asked for again: it would be gone by the answer.
  const [removed, setRemoved] = useState<string | null>(null);
  const replies = useQuery({
    ...repliesQuery(id ?? ''),
    enabled: Boolean(id && current && removed !== id),
  });
  const [copyOpen, setCopyOpen] = useState(false);
  const [asShown, setAsShown] = useStored(
    'vitrine.sessions.copyAsShown',
    (raw) => raw === '1',
    (on) => (on ? '1' : ''),
  );
  const [copyFormat, setCopyFormat] = useStored<CopyFormat>('vitrine.sessions.copyFormat', (raw) =>
    raw === 'plain' ? 'plain' : 'markdown',
  );
  const [selected, setSelected] = useState(false);
  // The bar's own Mode and Model button showed as its menu opened.
  const [controlsInBar, setControlsInBar] = useState(false);
  const statusSeen = useRef<string | null>(null);
  const status = current ? `${current.id}:${current.state}:${current.status ?? ''}` : null;
  useEffect(() => {
    const was = statusSeen.current;
    statusSeen.current = status;
    if (!id || was === null || status === null || was === status) return;
    const reread = () => void client.invalidateQueries({ queryKey: ['hosted-replies', id] });
    reread();
    const later = window.setTimeout(reread, 1500);
    return () => window.clearTimeout(later);
  }, [status, id, client]);

  // Opened from the terminal, the panel gives the keys back to it when it closes.
  const copyFromTerminal = useRef(false);
  const openCopy = () => {
    if (!id) return false;
    copyFromTerminal.current = document.activeElement?.closest('[data-terminal]') != null;
    setCopyOpen(true);
    void replies.refetch();
  };
  /** The last reply on the clipboard, as Markdown or plain text; the note over the terminal says so. */
  const copyReply = (format: CopyFormat = 'markdown', target: string | null = id) => {
    if (!target) return false;
    // Said over the terminal for the open session while it shows; for the chat, or another row
    // (its menu), in a toast.
    const say = (text: string, error = false) =>
      target === id && !chat
        ? terminal.current?.say(text, error)
        : error
          ? toast.error(text)
          : toast.success(text);
    const as = (text: string) => (format === 'plain' ? plainText(text) : text);
    const done = (ok: boolean) => say(ok ? COPY.copiedReply : COPY.refused, !ok);
    if (target === id && replies.data && !replies.isFetching) {
      const latest = replies.data.replies[0];
      if (!latest) say(COPY.noReply, true);
      else void putOnClipboard(as(latest.text)).then(done);
      return;
    }
    // Being read just now: the clipboard takes it once it is here.
    let none = false;
    const text = client.fetchQuery(repliesQuery(target)).then((r) => {
      const latest = r.replies[0];
      if (!latest) {
        none = true;
        throw new Error(COPY.noReply);
      }
      return as(latest.text);
    });
    void putOnClipboard(text).then((ok) => (none ? say(COPY.noReply, true) : done(ok)));
  };
  const copyKey = (what: 'reply' | 'pieces') => (what === 'reply' ? copyReply() : openCopy());
  // Mod+Shift+L and Mod+Shift+X anywhere on the page (the terminal answers them itself while it
  // has the keys).
  const copyKeyRef = useRef(copyKey);
  useEffect(() => {
    copyKeyRef.current = copyKey;
  });
  useEffect(() => {
    if (listOnly) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !event.shiftKey) return;
      if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      const key = event.key.toLowerCase();
      if ((key !== 'l' && key !== 'x') || dialogOpen()) return;
      event.preventDefault();
      copyKeyRef.current(key === 'l' ? 'reply' : 'pieces');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mac, listOnly]);

  // The list as the owner set it up: filtered, ordered, grouped; folded groups stay folded.
  // A grouping and order this browser has not chosen follow the owner's settings.
  const settingsRead = useQuery(settingsQuery);
  const settings = settingsRead.data?.settings;
  const pauseAll = usePauseAll();
  // Chat | Terminal: two views of the open session (features/chat/pane-switch.tsx).
  const chatInput = useRef<HTMLTextAreaElement>(null);
  // On a phone a session opens on its chat unless this browser chose the terminal (docs/web.md,
  // "On a phone"): the default view set at the desk is the desk's.
  const phone = usePhoneLayout();
  const [storedPane, setStoredPane, paneChosen] = usePaneView(
    phone ? 'chat' : settings?.sessionDefaultView,
  );
  // A screen of Claude Code's own the chat cannot draw (/model, /login...): the terminal shows for
  // it, not stored, and the chat again once Claude no longer waits on it (docs/chat.md).
  const [screenFor, setScreenFor] = useState<{
    id: string;
    name: string | null;
    auto: boolean;
  } | null>(null);
  const screenAsked = useRef<number | null>(null);
  // The session whose terminal the person asked for (Show the terminal, the views' switch, T): it
  // takes the keys as it shows. Under a finger they come with a tap, and the keyboard with them.
  const terminalAsked = useRef<string | null>(null);
  const setPaneView = (next: PaneView) => {
    setScreenFor(null);
    setStoredPane(next);
    terminalAsked.current = next === 'terminal' && chat && !finger ? id : null;
  };
  const forScreen = screenFor !== null && screenFor.id === id;
  // What the session runs in decides what its page offers (lib/session-kind.ts): one through the
  // Agent SDK has its chat, and no terminal is mounted for it. Asked for its terminal (T, the
  // bar's button, a link), a panel says so above the chat (`sdkPanel`: the session it shows for).
  const kind = kindOffer(current);
  const [sdkPanel, setSdkPanel] = useState<string | null>(null);
  /** A session that stayed in its kind when it was to go on in the other, and why. */
  const [kept, setKept] = useState<{ id: string; why: string } | null>(null);
  const showView = (s: HostedSession, next: PaneView) => {
    if (kindOffer(s).terminal) setPaneView(next);
    else setSdkPanel(next === 'terminal' ? s.id : null);
  };
  // The address's view counts from the first draw: the terminal attaches as the view it is in.
  const paneView: PaneView = paneOf(current, pane ?? (forScreen ? 'terminal' : storedPane));
  const chat = paneView === 'chat';
  const paneKnown = pane !== null || forScreen || paneChosen || !settingsRead.isPending;
  // Arrived at in its chat, at a desk: the keys are in the message box.
  const finger = phone || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  const arrive = useArrivalFocus({
    id,
    onPage: !listOnly,
    // Until the session is known, neither is its view: one through the Agent SDK has no terminal,
    // whatever this browser shows for the others.
    chat: finger ? false : paneKnown && current ? chat : null,
    box: chatInput,
  });
  useEffect(() => {
    if (chat || terminalAsked.current === null) return;
    const here = terminalAsked.current === id;
    terminalAsked.current = null;
    if (here) terminal.current?.ask();
  });
  // Fit to this phone, offered by the terminal on a paired device (phone-fit-store.ts).
  const phoneFit = usePhoneFit(current?.id);
  const screenGone =
    screenFor !== null &&
    (screenFor.id !== id || current?.state !== 'running' || current.status !== 'waiting');
  useEffect(() => {
    if (!screenGone) return;
    const back = screenFor?.id === id;
    setScreenFor(null);
    if (back) window.setTimeout(() => chatInput.current?.focus(), 50);
  }, [screenGone, screenFor, id]);
  const showForScreen = (screen?: { name: string | null; at: number; auto: boolean }) => {
    if (!screen || !current) return setPaneView('terminal');
    if (screenAsked.current === screen.at) return;
    screenAsked.current = screen.at;
    setScreenFor({ id: current.id, name: screen.name, auto: screen.auto });
    // Its keys go to the screen at once.
    window.setTimeout(() => terminal.current?.focus(), 50);
  };
  const listDefaults: ListDefaults = {
    group: settings?.sessionsGroup ?? DEFAULT_VIEW.group,
    order: settings?.sessionsOrder ?? DEFAULT_VIEW.order,
  };
  // The owner's life-cycle limits, for the words that name them ("Slept after 6 h idle").
  const limits: LifecycleLimits = {
    sleepAfterHours: settings?.sessionSleepAfterHours ?? 6,
    archiveAfterDays: settings?.sessionArchiveAfterDays ?? 30,
  };
  const [storedView, setStoredView] = useStored(LIST_VIEW_KEY, (raw) => raw);
  const stored = parseView(storedView, listDefaults);
  // One computer's sessions, while the one chosen is linked; else every computer's.
  const computer = filterNow(stored.filters.computer ?? 'all', others.list);
  const hereToo = passesComputer(computer, null);
  const view: ListView = {
    ...stored,
    filters: {
      ...stored.filters,
      computer: computer === 'all' ? undefined : computer,
      team: teamFilter(stored.filters.team, list.data),
    },
  };
  const setView = (next: ListView) => setStoredView(viewWord(next, listDefaults));
  // The Archived view, from a toast that outlives this render.
  const showArchived = useRef(() => {});
  useEffect(() => {
    showArchived.current = () =>
      setView({ ...view, filters: { ...view.filters, quick: 'archived' } });
  });
  const query = useDeferredValue(view.filters.query);
  const filtering = hasFilters(view.filters);
  // By project, the owner's groups inside each project (lib/session-groups.ts).
  const sessionGroups = list.data?.groups;
  // The teams, whose headings come first (docs/teams.md); absent while they are off.
  const teams = list.data?.teams;
  // By ticket, the headings name each ticket's title as the board's cards know it.
  const cards = useQuery({ ...boardQuery, enabled: view.group === 'ticket' }).data?.sessions;
  // Filtered, ordered, grouped: the same function draws the header's session switcher.
  const { sorted, groups } = listShown(
    {
      sessions: hereToo ? sessions : [],
      view,
      sessionGroups,
      stateLabel: TERMINAL.state,
      titles: ticketTitles(cards ?? []),
      teams,
    },
    query,
  );
  // A team just made has its heading before it has a session.
  const listed = sorted.length > 0 || hasTeamHeadings(groups);
  // The Archived view's rows shown under the filter: what Remove for good offers to take, on the
  // Mac only (src/server/mac-only.ts), so a paired device has none.
  const archivedShown =
    view.filters.quick === 'archived' && !isPairedDevice() ? sorted.filter(isArchived) : [];
  const { isUnseen, isNewBranch, markRead } = useSeen(current);
  // The branches of a session fold under its row (lib/threads.ts).
  const threads: ThreadView = {
    collapsed: view.collapsed,
    order: view.order,
    open: current?.id ?? null,
    filtering,
    isNew: isNewBranch,
  };
  const shownIds = visibleIds(groups, (run) => threadIds(run, threads));
  const linkedShown = linked.filter((r) => passesComputer(computer, r.computerId));
  const computers = computerGroups(listRows(linkedShown), view.collapsed);
  const needs = askingCount(sessions);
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

  // ?pane=terminal (a chat elsewhere that cannot draw what the terminal shows): that view, then the
  // address forgets it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per address that asks
  useEffect(() => {
    if (!pane) return;
    // Known to have no terminal, its panel shows and the pane's stored choice stays.
    if (pane === 'terminal') setSdkPanel(id);
    if (kind.terminal) setPaneView(pane);
    if (pane === 'terminal' && kind.terminal && !finger) terminalAsked.current = id;
    void navigate({
      to: '/sessions/{-$id}',
      params: { id: id ?? undefined },
      search: {},
      replace: true,
    });
  }, [pane, id]);

  // The third view, Overview: the session's own page, what it did (features/session/session-page.tsx).
  const openOverview = (s: HostedSession) => {
    if (!s.claudeSessionId) return false;
    void navigate({ to: '/s/$id', params: { id: s.claudeSessionId } });
  };

  const action = useHostedAction();
  const rename = useRenameHosted();
  const remove = useRemoveHosted();
  const reorder = useReorderHosted();
  const groupWrites = useGroupWrites();
  // The group whose name is edited in place (a new one, or Rename group).
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  /** What the open session's menus offer to move it between its project's groups. */
  const groupsOf = (s: HostedSession) =>
    sessionGroups
      ? groupChoices([s], [projectKey(s)], sessionGroups, view.group === 'project')
      : undefined;
  const teamActions = useTeamActions();
  const teamById = (team: string) => teams?.find((t) => t.id === team);
  const openHosted = useOpenHosted();
  const keepAwake = useKeepAwake();
  const limitCarryOn = useLimitCarryOn();
  const continueHosted = useContinueHosted();
  const archiveHosted = useArchiveHosted();
  const sendAnswer = useSendAnswer();
  const compactHosted = useCompactHosted();
  const wakeUpAction = useWakeUpAction();
  const cancelSelfControl = useCancelSelfControl();
  // Compact: the session whose dialog asks for a focus (null: closed).
  const [compactFor, setCompactFor] = useState<HostedSession | null>(null);

  const go = (to: string | null, focus: boolean) => {
    setFocusOnAttach(focus);
    void navigate({ to: '/sessions/{-$id}', params: { id: to ?? undefined } });
  };

  const fail = (what: string) => (error: Error) => toastFailure(what, error);

  // Rows chosen for Done on several at once (Cmd or Ctrl click, Shift click, x), and the last
  // one chosen, where a Shift click's run starts. Only rows still listed count.
  const [chosenIds, setChosen] = useState<string[]>([]);
  // Remove for good: the rows its confirmation is open for.
  const [forGood, setForGood] = useState<string[] | null>(null);
  const anchor = useRef<string | null>(null);
  const chosen = chosenShown(chosenIds, shownIds);
  const choose = (s: HostedSession, how: 'toggle' | 'range') => {
    setChosen(chooseRows(chosen, s.id, how, shownIds, anchor.current));
    anchor.current = s.id;
  };

  const wakeSession = (s: HostedSession) =>
    openHosted.mutate({ id: s.id }, { onError: fail(`${TERMINAL.wake}: ${hostedTitle(s)}`) });
  // Opening a sleeping session wakes it: at once for a click, Enter, a link or the page loaded on
  // it; after the choice rests for j and k (none while rows are being chosen); not when a link or
  // a command from outside Vitrine opened the tab on it.
  const wakeOnOpen = useWakeOnOpen(
    id,
    kind.wakeOnOpen ? current : undefined,
    wakeSession,
    chosen.length > 0,
  );

  // Whose prompts are declined while the owner is away is a setting: the sessions left waiting.
  const patchSettings = usePatchSettings();
  // Accept prompts by itself: the session whose switch asks to be turned on (null: no question).
  const [accepting, setAccepting] = useState<{ session: HostedSession; via: AutoAcceptVia } | null>(
    null,
  );
  const switchAccept = (s: HostedSession, on: boolean, via: AutoAcceptVia) =>
    setAutoAccept(s.id, on, via).then(
      () => {
        void client.invalidateQueries({ queryKey: HOSTED_KEY });
        toast.success(on ? AUTO.on(hostedTitle(s)) : AUTO.off(hostedTitle(s)));
      },
      fail(`${AUTO.failed}: ${hostedTitle(s)}`),
    );
  /** What the setting accepts, in its own words, and after how long. */
  const acceptKinds = settings?.autoAccept ?? accepting?.session.autoAccept?.kinds ?? 'nothing';
  const kindsSetting = settingOf('autoAccept');
  const acceptWords =
    (kindsSetting?.type === 'choice'
      ? kindsSetting.options.find((o) => o.value === acceptKinds)?.label
      : null) ?? acceptKinds;

  // Done: the dialog first (what each leaves open), then archive, with Undo in the toast.
  const [doneFor, setDoneFor] = useState<HostedSession[] | null>(null);
  /** Rows left the list: the next one takes the focus (the one before when they were last). */
  const focusNext = (gone: readonly string[]) => {
    const next = focusAfter(shownIds, gone);
    requestAnimationFrame(() => {
      const row = next ? rowLink(next) : null;
      (row ?? document.querySelector<HTMLElement>('[data-new-session]'))?.focus();
    });
  };
  const archive = (targets: readonly HostedSession[], archived: boolean, undo = true) => {
    const ids = targets.map((s) => s.id);
    const one = targets.length === 1 ? targets[0] : undefined;
    archiveHosted.mutate(
      { ids, archived },
      {
        onSuccess: () => {
          setChosen((was) => was.filter((c) => !ids.includes(c)));
          if (archived && id && ids.includes(id)) go(null, false);
          // Done leaves the list, Bring back the Archived view; Undo brings them back.
          if (undo) focusNext(ids);
          const words = archived
            ? one
              ? LIFECYCLE.archivedToast(shortName(hostedTitle(one)))
              : LIFECYCLE.archivedToastMany(ids.length)
            : one
              ? LIFECYCLE.backToast(shortName(hostedTitle(one)))
              : LIFECYCLE.backToastMany(ids.length);
          toast.success(words, {
            // Long enough to reach Undo; the one after Undo itself goes as any other.
            duration: undo ? UNDO_TOAST_MS : undefined,
            action: undo
              ? { label: LIFECYCLE.undo, onClick: () => archive(targets, !archived, false) }
              : undefined,
            // Where they went: the Archived view, beside Undo.
            cancel:
              undo && archived
                ? { label: LIFECYCLE.showArchived, onClick: () => showArchived.current() }
                : undefined,
          });
        },
        onError: fail(archived ? LIFECYCLE.archiveFailed : LIFECYCLE.bringBackFailed),
      },
    );
  };
  /**
   * Stop: puts the ones that run to sleep, as the list has them now (one that fell asleep since its
   * menu opened has nothing to stop). The toast names it, or how many, and Wake takes it back.
   */
  const putToSleep = (targets: readonly HostedSession[]) => {
    const run = (list: readonly HostedSession[], what: 'stop' | 'wake') =>
      Promise.all(
        list.map((s) =>
          action.mutateAsync({ id: s.id, action: what }).then(
            () => [s],
            (error: Error) => {
              fail(`${TERMINAL[what]}: ${hostedTitle(s)}`)(error);
              return [];
            },
          ),
        ),
      ).then((done) => done.flat());
    void run(stoppable(targets, sessions), 'stop').then((slept) => {
      const one = slept[0];
      if (!one) return;
      toast.success(
        slept.length === 1
          ? LIFECYCLE.sleptToast(shortName(hostedTitle(one)))
          : LIFECYCLE.sleptToastMany(slept.length),
        {
          duration: UNDO_TOAST_MS,
          action: { label: TERMINAL.wake, onClick: () => void run(slept, 'wake') },
        },
      );
    });
  };
  /** Done on the rows chosen, else on the open session. */
  const doneWith = (fallback: HostedSession | undefined) => {
    const picked = sessions.filter((s) => chosen.includes(s.id) && !isArchived(s));
    const targets =
      picked.length > 0 ? picked : fallback && !isArchived(fallback) ? [fallback] : [];
    if (targets.length === 0) return false;
    setDoneFor(targets);
  };

  const actions: SessionListActions = {
    open: (s) => {
      setFocusOnAttach(true);
      // A click on the open session's row asks for it too: it wakes now, without the dwell.
      if (s.id === id) wakeOnOpen.wakeNow();
      else wakeOnOpen.mark('click');
    },
    choose,
    done: (s) => setDoneFor([s]),
    bringBack: (s) => archive([s], false),
    // On lets the session act without being asked: it asks once, naming it. Off does not ask.
    autoAccept: (s, on, via) =>
      on ? setAccepting({ session: s, via }) : switchAccept(s, false, via),
    declineAway: (s, on) => {
      const left = (settings?.declineExcept ?? []).filter((of) => of !== s.id);
      patchSettings.mutate(
        { declineExcept: on ? left : [...left, s.id] },
        {
          onSuccess: () => {
            void client.invalidateQueries({ queryKey: HOSTED_KEY });
            toast.success((on ? AUTO.declined : AUTO.leftWaiting)(hostedTitle(s)));
          },
          onError: fail(`${AUTO.failed}: ${hostedTitle(s)}`),
        },
      );
    },
    view: (s, view) => {
      showView(s, view);
      if (s.id === id) return;
      wakeOnOpen.mark('click');
      go(s.id, true);
    },
    interrupt: (s) => {
      interruptSession(s.id).catch(fail(`${BOX.interruptFailed}: ${hostedTitle(s)}`));
    },
    keepAwake: (s, on) =>
      keepAwake.mutate(
        { id: s.id, on },
        { onError: fail(`${LIFECYCLE.keepAwake}: ${hostedTitle(s)}`) },
      ),
    limitCarryOn: (s, on) =>
      limitCarryOn.mutate(
        { id: s.id, on },
        { onError: fail(`${WAKE_UP.carryOnSwitch}: ${hostedTitle(s)}`) },
      ),
    rename: (s, title) =>
      rename.mutate(
        { id: s.id, title },
        { onError: fail(`${TERMINAL.rename}: ${hostedTitle(s)}`) },
      ),
    stop: (targets) => putToSleep(targets),
    wake: (s) =>
      action.mutate(
        { id: s.id, action: 'wake' },
        { onError: fail(`${TERMINAL.wake}: ${hostedTitle(s)}`) },
      ),
    remove: (s) => setRemoving(s),
    reorder: (ids) => reorder.mutate(ids, { onError: fail(TERMINAL.reorder) }),
    newSession: (seed, from) =>
      openNewSession(seed.team ? { ...teamSeed(seed.team, sessions), ...seed } : seed, from),
    show: (s, then) => {
      const here = s.id === id;
      if (here && then === 'full') return setFull((f) => !f);
      if (here && then === 'list') return sidebar.setOpen(!sidebar.open);
      // The chat's find: the chat shows, its field takes the focus.
      if (then === 'find') {
        if (!here) go(s.id, false);
        showView(s, 'chat');
        setFindAsk((n) => n + 1);
        return;
      }
      if (here && then === 'activity') return setPanelOpen(!panelOpen);
      if (here && then === 'copy') return openCopy();
      if (here && then === 'type') return typeHere();
      // As a click on its row: it opens (a sleeping one wakes), its terminal taking the keys
      // unless a panel opens beside it.
      actions.open(s);
      if (!here) go(s.id, then !== 'activity' && then !== 'copy');
      if (then === 'full') setFull(true);
      if (then === 'list') sidebar.setOpen(false);
      if (then === 'activity' || then === 'answer') setPanelOpen(true);
      if (then === 'copy') setCopyOpen(true);
    },
    copyReply: (s, format) => copyReply(format, s.id),
    copySelection: () => void terminal.current?.copySelection('shown'),
    setAsShown: () => setAsShown(!asShown),
    sendAnswers: (s) => {
      if (!s.claudeSessionId) return;
      client
        .fetchQuery(answersQuery(s.claudeSessionId))
        .then(
          (data) => sendWaitingNow(data.items.filter(canChange), sendAnswer.mutateAsync),
          fail(ANSWER.sendFailed),
        );
    },
    continueSession: (s) =>
      continueHosted.mutate(s.id, {
        onSuccess: () => toast.success(LIFECYCLE.continued),
        onError: fail(LIFECYCLE.continue),
      }),
    compact: (s) => setCompactFor(s),
    wakeUp: (s, what) => {
      const next = nextWakeUp(s);
      if (!next) return;
      wakeUpAction.mutate(
        { id: next.id, action: what },
        {
          onSuccess: () => toast.success(what === 'now' ? wokenWords(next) : WAKE_UP.cancelled),
          onError: fail(`${WAKE_UP.failed}: ${hostedTitle(s)}`),
        },
      );
    },
    cancelSelf: (s) => {
      const asked = s.selfControl;
      if (!asked) return;
      cancelSelfControl.mutate(asked.id, {
        onSuccess: () => toast.success(SELF_CONTROL.cancelled[asked.action]),
        onError: fail(`${SELF_CONTROL.failed}: ${hostedTitle(s)}`),
      });
    },
    continueIn: (s, to) => {
      setKept(null);
      switchBacking(s.id, to)
        .then(
          () => {
            setSdkPanel(null);
            if (to === 'terminal') setPaneView('terminal');
            return client.invalidateQueries({ queryKey: HOSTED_KEY });
          },
          (error: Error) => setKept({ id: s.id, why: switchRefusal(error) }),
        )
        .then(() => {
          // Asked for from another session's row: it opens, in its new kind or with why not.
          if (s.id === id) return;
          wakeOnOpen.mark('click');
          go(s.id, to === 'terminal');
        });
    },
    markRead,
    doneMany: (list) => {
      if (list.length > 0) setDoneFor([...list]);
    },
    bringBackMany: (list) => {
      if (list.length > 0) archive(list, false);
    },
    removeForGood: (list) => {
      if (list.length > 0) setForGood(list.map((s) => s.id));
    },
    clearChoice: () => setChosen([]),
    moveToGroup: (list, group) => {
      const sessions = withBranches(groups, list, threads).map((s) => s.id);
      if (sessions.length === 0) return;
      const name = group ? (sessionGroups?.find((g) => g.id === group)?.name ?? null) : null;
      groupWrites.move.mutate(
        { sessions, group },
        {
          onSuccess: () => toast.success(GROUPS.moved(sessions.length, name)),
          onError: fail(GROUPS.failed),
        },
      );
    },
    newGroup: (list, key) => {
      const project = key ?? (list[0] ? projectKey(list[0]) : null);
      if (!project) return;
      const taken = (sessionGroups ?? [])
        .filter((g) => g.projectKey === project)
        .map((g) => g.name);
      groupWrites.create.mutate(
        {
          projectKey: project,
          name: newGroupName(taken),
          sessions: withBranches(groups, list, threads).map((s) => s.id),
        },
        {
          // Shown where it was made, its name ready to be typed over.
          onSuccess: ({ group }) => {
            if (view.collapsed.includes(project)) toggleGroup(project);
            setRenamingGroup(group.id);
          },
          onError: fail(GROUPS.failed),
        },
      );
    },
    addToTeam: (list, id, ask) => {
      const team = teamById(id);
      if (!team || list.length === 0) return;
      if (ask) askTeam({ kind: 'add', sessions: list, team });
      else teamActions.add(list, team);
    },
    newTeam: (list) => askTeam({ kind: 'new', sessions: list }),
    // Those of it under Needs you or a team's heading too: the group is where it says it is.
    teamOfGroup: (group) =>
      askTeam({
        kind: 'new',
        name: group.name,
        sessions: sessions.filter((s) => s.groupId === group.id && !isArchived(s)),
      }),
    leaveTeam: teamActions.takeOut,
    makeLead: teamActions.makeLead,
    openTeam: teamActions.open,
    renameTeam: teamActions.rename,
    endTeam: (id) => {
      const team = teamById(id);
      if (team) teamActions.end(team);
    },
  };

  /** What a group's heading menu does: rename it, move it among its project's, remove it. */
  const groupActions: GroupActions = {
    rename: (group, name) =>
      groupWrites.rename.mutate({ id: group.id, name }, { onError: fail(GROUPS.failed) }),
    move: (group, project, ids, by) => {
      const next = moveGroup(ids, group.id, by);
      if (!next) return;
      groupWrites.reorder.mutate(
        { projectKey: project, ids: next },
        {
          onError: fail(GROUPS.failed),
          // The heading's menu stays on it as it moves: the focus follows.
          onSettled: () =>
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>(`[data-group-heading="${CSS.escape(group.key)}"]`)
                ?.focus(),
            ),
        },
      );
    },
    remove: (group) =>
      groupWrites.remove.mutate(group.id, {
        onSuccess: (removed) =>
          toast.success(GROUPS.removed(removed.group.name), {
            action: {
              label: GROUPS.undo,
              onClick: () =>
                groupWrites.create.mutate(
                  { ...removed.group, sessions: removed.sessions },
                  { onError: fail(GROUPS.failed) },
                ),
            },
          }),
        onError: fail(GROUPS.failed),
      }),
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
  const chooseSession = (to: string, focusRow: boolean) => {
    go(to, false);
    if (focusRow) requestAnimationFrame(() => rowLink(to)?.focus());
  };
  const inList = () =>
    document.activeElement?.closest('[data-session-link], [data-group-heading]') != null;
  // j and k follow the list as shown: across groups, past folded ones.
  const step = (by: 1 | -1) => {
    const next = stepFrom(shownIds, id, by);
    if (!next) return;
    // Passing over rows shows their last screen only; the choice resting on one wakes it.
    wakeOnOpen.mark('step');
    chooseSession(next, inList());
  };
  /** Opens the thread around a session, and the headings and groups given, where they are folded. */
  const unfoldTo = (to: string, keys: readonly string[] = []) => {
    const collapsed = unfoldAround(groups, to, threads).filter((k) => !keys.includes(k));
    if (collapsed.length !== view.collapsed.length) setView({ ...view, collapsed });
  };
  // w: the next session that needs the owner, in the list's order; one a filter hides, too.
  const nextNeeds = () => {
    const pool = sorted.some((s) => stateOf(s) === 'needs')
      ? sorted
      : sortSessions(sessions, view.order);
    const next = nextNeedingYou(pool, id);
    if (!next) return false;
    // Its heading, and its group's when it is in one, unfold so its row shows.
    const around = keysAround(groups, next.id);
    unfoldTo(next.id, around.length > 0 ? around : [groupKeyOf(next, view.group)]);
    wakeOnOpen.mark('step');
    chooseSession(next.id, inList());
  };
  // A branch made here: its thread unfolds, with its heading and group, so its new row shows.
  useEffect(() =>
    onBranched((_made, { session }) => {
      setFocusOnAttach(true);
      if (session) unfoldTo(session.id, keysAround(groups, session.id));
    }),
  );
  // The open session's row shows, however it was opened (its address, a link, the palette): a
  // thread folded by hand opens around it once, and the list scrolls to it. Folded again while it
  // is open, it stays folded.
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const open = current?.id ?? null;
    if (open === shownFor.current || (open && settingsRead.isPending)) return;
    shownFor.current = open;
    if (!open) return;
    unfoldTo(open);
    // Once the thread has drawn.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => rowLink(open)?.scrollIntoView({ block: 'nearest' })),
    );
  });
  // o: folds the group of the heading in focus, else the chosen session's.
  const foldGroup = () => {
    const heading = document.activeElement?.getAttribute('data-group-heading');
    // The innermost: the chosen session's group when it is in one, else its heading.
    const key =
      heading ??
      (current ? (innerKey(groups, current.id) ?? groupKeyOf(current, view.group)) : null);
    // Not grouped, the teams alone fold.
    if (!key || (view.group === 'none' && !teamOfKey(key))) return false;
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
    // Enter on a session only passed over with j or k asks for it: it wakes now.
    if (current && current.state !== 'running') wakeOnOpen.wakeNow();
    if (chat) chatInput.current?.focus();
    else terminal.current?.focus();
  };
  /**
   * What a key acts on: the session whose row has the focus (its menu shows the key), else the
   * open one. A row reached by Tab or the arrows is the one in front of the person.
   */
  const keyTarget = (): HostedSession | undefined => {
    const row = document.activeElement?.closest<HTMLElement>('[data-session-row]');
    const focused = row ? sessions.find((s) => s.id === row.dataset.sessionRow) : undefined;
    return focused ?? current;
  };
  /** Runs a key's action for its target: the open session's own way, else as its row's menu does. */
  const onTarget = (run: (s: HostedSession) => unknown) => () => {
    const s = keyTarget();
    if (!s) return false;
    run(s);
  };
  // On every page: the list in the app's column answers it on the others.
  useShortcuts('everywhere', { nextNeeds });
  useShortcuts(listOnly ? null : 'terminals', {
    'terminals.next': () => step(1),
    'terminals.prev': () => step(-1),
    'terminals.search': () => {
      filterInput.current?.focus();
      filterInput.current?.select();
    },
    'terminals.toggleGroup': foldGroup,
    'terminals.focus': typeHere,
    'terminals.new': () => openNewSession({}),
    // Full window; with no session to show, what the list shows (its View menu).
    'terminals.full': () => {
      const s = keyTarget();
      if (s) actions.show(s, 'full');
      else return press(document.querySelector<HTMLElement>('[data-list-view]'));
    },
    // L, as ⌘B: the column with the list hides or shows (components/app-sidebar.tsx).
    'terminals.list': () => (listState ? sidebar.toggleSidebar() : false),
    'terminals.find': () => (current?.claudeSessionId ? actions.show(current, 'find') : false),
    'terminals.copyReply': onTarget((s) => copyReply('markdown', s.id)),
    'terminals.copyPieces': onTarget((s) => actions.show(s, 'copy')),
    'terminals.activity': onTarget((s) => actions.show(s, 'activity')),
    'terminals.view': onTarget((s) => {
      // Without a terminal, T shows and closes the panel that stands in its place.
      const inPlace = !kindOffer(s).terminal && sdkPanel === s.id;
      const next = chat && !inPlace ? 'terminal' : 'chat';
      return s.id === id ? showView(s, next) : actions.view(s, next);
    }),
    'terminals.overview': () => {
      const s = keyTarget();
      return s ? openOverview(s) : false;
    },
    'terminals.choose': onTarget((s) => choose(s, 'toggle')),
    'terminals.done': () => doneWith(keyTarget()),
    // In the row that has the focus, else in the open session's bar.
    'terminals.rename': () => {
      const row = document.activeElement?.closest<HTMLElement>('[data-session-row]');
      const focused = row ? sessions.find((s) => s.id === row.dataset.sessionRow) : undefined;
      if (focused) setRenaming(focused.id);
      else if (current) setBarRenaming(current.id);
      else return false;
    },
  });

  const refused = list.error instanceof ApiError && list.error.status === 403;
  // The heavy slot: who holds it and who waits, in the bar and on their rows.
  const slot = useQuery({ ...slotQuery, enabled: list.data !== undefined });
  const look = current ? hostedLook(current) : null;
  // Running elsewhere, the bar says what can be done with it here, as its row and its chat do.
  const barCan = current ? sessionCan({ hosted: current, daemon }) : null;
  // Resumed by itself after a forced restart, maybe cut off in the middle of a turn.
  const restart = current ? restartWords(current) : null;
  // Brought over and never run here: no terminal to type in, so none to leave.
  const screenless = current ? current.state !== 'running' && current.startedAt === null : false;
  const empty = noneShown(view.filters);

  // The split: the list's width as the owner left it (else the window's default), kept in px as
  // the window changes; the terminal takes the rest.
  // A phone on its side is as wide, and still shows one at a time.
  const wide = useWide() && !phone;
  // The list is in the app's column: hidden with it (⌘B, L), a drawer on a phone (lib/column.ts).
  const listState = listView(sidebar.isMobile, sidebar.open);
  // The Activity panel sits beside the terminal while the terminal keeps a usable width.
  const [boxRef, boxWidth] = useWidth<HTMLElement>();
  const docked = wide && boxWidth >= DOCK_WIDTH + TERMINAL_MIN;
  // The simple mode has no Activity panel, nor the heavy slot's mark (lib/modes.ts PARTS).
  const modes = useMode();
  const activityShown = partShows('activity', modes.ctx);
  const panelOpen = activityShown && (docked ? activityOpen : sheetOpen);
  const setPanelOpen = (on: boolean) => (docked ? setActivityOpen(on) : setSheetOpen(on));
  // What each running session does now (its newest calls), for its row and the bar.
  useRunningPoller(sessions.filter((s) => s.state === 'running'));
  const nowData = useNowData();
  const doingOf = (s: HostedSession) =>
    s.state === 'running' ? doingFrom(nowData, s.claudeSessionId) : null;
  const doing = current ? doingOf(current) : null;
  // The bar's facts after the state: what it waits on, what it does now, or where it runs, its
  // project and its folder where that says more (the whole path is the tooltip's).
  const barDetails = current
    ? (look?.needsYou && waitingWords(current)) ||
      restart?.words ||
      doing?.words ||
      [projectLabel(current), rowPlace(current, true)].filter(Boolean).join(' · ')
    : '';
  // Idle is what the mark says: in words only for a screen reader.
  const barIdle = current ? stateOf(current) === 'idle' : false;

  // The list draws in the app's column (components/column-slot.ts); on a phone with no session
  // open, where the column is a drawer, in the page as before.
  const listInPage = !listOnly && !wide && !id && !columnSlot;
  // On a phone the list is the page, and its bar the page's: its name is the h1.
  const headInList = listInPage && phone;
  // Nothing open: the home pane, unless the sessions cannot be listed, or none was ever started
  // and nothing needs the owner (lib/home.ts homeShows; the empty state then says why, or how to
  // start one). Questions and items of sessions Vitrine does not run count too. On a phone it
  // sits over the list.
  const noneHosted =
    !listOnly && !id && !refused && list.data !== undefined && sessions.length === 0;
  const todo = useQuery({ ...todoQuery('open'), enabled: noneHosted }).data;
  const home =
    !listOnly &&
    !id &&
    !refused &&
    homeShows(list.data ? sessions.length : null, noneHosted ? needsCards(todo).length : 0);
  const herdrHere = herdr.data?.installed === true;
  // Whether Vitrine knows a session at all, run here or not; undefined until the board is read.
  const noSessionKnown =
    useQuery({ ...boardQuery, select: (board) => board.sessions.length === 0 }).data === true;
  // Said before anything is started; null and absent claim nothing (HostedSessionsResponse).
  const noClaude = list.data?.claudeFound === false && sessions.length === 0;
  const [looking, setLooking] = useState(false);
  const introNew = useRef<HTMLButtonElement>(null);
  const lookAgain = () => {
    if (looking) return;
    setLooking(true);
    void list.refetch().then(({ data }) => {
      setLooking(false);
      // Found: the button goes, and the focus with it to what comes next.
      if (data?.claudeFound === false) return;
      (introNew.current ?? document.querySelector<HTMLElement>('[data-new-session]'))?.focus();
    });
  };
  // The page with every session's work, named only in the mode that shows it (lib/modes.ts).
  const everySession = pageShows('/everything', modes.ctx) ? (
    <>
      {' '}
      {TERMINAL.everySession}{' '}
      <Link to="/everything" className={INLINE_LINK}>
        {EVERYTHING}
      </Link>
      .
    </>
  ) : null;
  const firstStart = !refused && list.data !== undefined && sessions.length === 0;
  const checkAgain = noClaude && (
    <Button
      variant="outline"
      aria-disabled={looking}
      className="aria-disabled:opacity-50 pointer-coarse:h-11"
      onClick={lookAgain}
    >
      {looking ? <Spinner /> : <RotateCw aria-hidden="true" />}
      {NO_CLAUDE.again}
    </Button>
  );
  const introWords = (
    <>
      <p>
        {refused ? (
          list.error?.message
        ) : noClaude ? (
          <span data-no-claude="">
            {NO_CLAUDE.first} {NO_CLAUDE.how}{' '}
            <Link
              to="/guide"
              search={{ page: NO_CLAUDE.page }}
              data-touch=""
              className={INLINE_LINK}
            >
              {NO_CLAUDE.link}
            </Link>
          </span>
        ) : firstStart ? (
          TERMINAL.noneBody(herdrHere)
        ) : (
          <>
            {TERMINAL.pickOne}
            {everySession}
          </>
        )}
      </p>
      {firstStart && noSessionKnown && (
        <p data-older-sessions="">
          {TERMINAL.older}{' '}
          <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
            <Phrase>{TERMINAL.olderCommand}</Phrase>
            <CopyButton
              text={TERMINAL.olderCommand}
              what={TERMINAL.olderCopied}
              label={TERMINAL.olderCopy}
              className="pointer-coarse:size-11"
            />
          </span>
        </p>
      )}
      {firstStart && (
        <p>
          <Link to="/guide" search={{ page: 'start/start-here' }} data-touch="">
            {TERMINAL.noneGuide}
          </Link>
        </p>
      )}
    </>
  );
  // The empty state: why nothing lists, or how to start a first session (with herdr's import).
  const intro = (
    <EmptyState
      icon={refused ? ServerOff : SquareTerminal}
      title={refused ? TERMINAL.offTitle : firstStart ? TERMINAL.noneTitle : TERMINAL.noneOpen}
      className="m-auto border-0 bg-transparent"
      action={
        refused ? undefined : (
          <>
            <Button ref={introNew} onClick={(event) => openNewSession({}, event.currentTarget)}>
              <Plus aria-hidden="true" /> {TERMINAL.newSession}
            </Button>
            {checkAgain}
            {/* A first start where herdr is on the machine: its import, here as in Settings. */}
            {firstStart && herdrHere && (
              <Button variant="outline" onClick={() => setHerdrOpen(true)}>
                <ArrowDownToLine aria-hidden="true" /> {TERMINAL.importHerdr}
              </Button>
            )}
          </>
        )
      }
    >
      {introWords}
    </EmptyState>
  );

  const nav = (
    <nav
      aria-label={TERMINAL.list}
      // The frame's ground wherever it stands, as its sticky headings have: the cards stand on it.
      className="flex h-full min-h-0 w-full flex-col bg-sidebar"
    >
      <ListControls
        ready={list.data !== undefined}
        heading={headInList ? 'h1' : 'h2'}
        // The first screen on a phone has its own New session, filled, under its words.
        onNew={
          list.data && !refused && !(headInList && firstStart)
            ? (from) => openNewSession({}, from)
            : null
        }
        density={settingsRead.data?.settings.sessionsDensity ?? 'compact'}
        pauseAll={sessions.some((s) => s.long) ? pauseAll : null}
        notice={
          list.data &&
          (daemon ? (
            <PausedAll all={pauseAll} shown={sessions.some((s) => s.long)} />
          ) : (
            <div
              role="status"
              className="mx-3 my-2 border-mark-waiting border-l-2 pl-2 text-waiting-ink text-xs"
            >
              <p className="font-semibold">{TERMINAL.daemonTitle}</p>
              <p className="mt-0.5">
                <Phrase>{TERMINAL.daemonCommand}</Phrase> {TERMINAL.daemonAfter}
              </p>
            </div>
          ))
        }
        view={view}
        onView={setView}
        sessions={sessions}
        sdkOn={settingsRead.data?.settings.sdkSessions === true}
        groupKeys={
          view.group === 'none'
            ? groups.filter((g) => g.team).map((g) => g.key)
            : groups.flatMap((g) => [g.key, ...(g.folders ?? []).map((f) => f.key)])
        }
        teams={teams}
        inputRef={filterInput}
        openHidden={Boolean(id && current && filtering && !sorted.some((s) => s.id === id))}
        // With one computer chosen, linked ones' rows count too; else the count is this one's.
        matches={sorted.length > 0 || (computer !== 'all' && linkedShown.length > 0)}
        shown={sorted.length + (computer === 'all' ? 0 : linkedShown.length)}
        total={sessions.length + (computer === 'all' ? 0 : linked.length)}
        computers={computerGroup({
          choices: others.filters,
          value: computer,
          here: sessions.filter((s) => !isArchived(s)).length,
          rows: linked,
          onChange: (next) =>
            setFilters({ ...view.filters, computer: next === 'all' ? undefined : next }),
        })}
        onSubmit={() => {
          const first = shownIds[0];
          if (!first) return;
          wakeOnOpen.mark('enter');
          chooseSession(first, true);
        }}
        onLeave={backToList}
      />
      {/* Rows truncate to the list's width: it never scrolls sideways, at any width. On a phone
          the page's one scrolling region, under the filter (app.css, "Scrolling on a phone"). */}
      <div
        ref={phone ? PHONE_LIST : undefined}
        data-page-scroll="list"
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pt-0.5 pb-2 phone:px-3 phone:pb-4"
      >
        {list.isPending ? (
          <div role="status" aria-label="Loading" className="grid gap-(--session-gap) pt-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-(--session-one-h) rounded-(--list-radius)" />
            ))}
          </div>
        ) : refused ? (
          <p className="px-3 py-2 text-muted-foreground text-sm">{list.error?.message}</p>
        ) : sessions.length === 0 ? (
          listInPage && !home ? (
            // No pane beside it (a phone): the first screen's words and its New session stand here.
            <EmptyState
              icon={SquareTerminal}
              title={TERMINAL.noneTitle}
              className="mt-0 min-h-full border-0 bg-transparent"
              action={
                <>
                  <Button
                    data-new-session=""
                    className="pointer-coarse:h-11"
                    onClick={(event) => openNewSession({}, event.currentTarget)}
                  >
                    <Plus aria-hidden="true" /> {TERMINAL.newSession}
                  </Button>
                  {checkAgain}
                </>
              }
            >
              {introWords}
            </EmptyState>
          ) : (
            // One line. Its New session is filled where no first screen beside it has one.
            <div className="grid justify-items-start gap-2 px-3 py-3 text-sm">
              <p className="text-muted-foreground">{TERMINAL.noneList}</p>
              {listOnly && (
                <Button size="sm" onClick={(event) => openNewSession({}, event.currentTarget)}>
                  <Plus aria-hidden="true" /> {TERMINAL.newSession}
                </Button>
              )}
            </div>
          )
        ) : !hereToo && linkedShown.length > 0 ? null : !listed ? (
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
            computers={computers}
            threads={threads}
            onToggleThread={(head, folded) =>
              setView({ ...view, collapsed: toggleThread(view.collapsed, head, folded) })
            }
            slotRoleOf={(s) => slotRole(slot.data, s)}
            doingOf={doingOf}
            chosen={chosen}
            limits={limits}
            openView={{ activity: panelOpen, full, list: listState }}
            paneView={paneView}
            sessionGroups={sessionGroups}
            groupActions={groupActions}
            teams={teams}
            renamingGroup={renamingGroup}
            onRenamingGroup={setRenamingGroup}
            openProject={(project) => void navigate({ to: '/p/$id', params: { id: project } })}
            pageList={!listOnly}
          />
        )}
        {/* A linked computer's sessions are listed too where this one has none to list. */}
        {list.data !== undefined &&
          !refused &&
          !listed &&
          computers.map((group) => (
            <ComputerGroup
              key={group.key}
              group={group}
              now={now}
              onToggle={() => toggleGroup(group.key)}
            />
          ))}
      </div>
      <RemoveForGoodDialog
        ids={forGood}
        onClose={() => setForGood(null)}
        onRemoved={(done) => {
          const went = new Set([...done.sessions, ...done.hosted]);
          setChosen((was) => was.filter((c) => !went.has(c)));
          if (id && went.has(id)) go(null, false);
        }}
      />
      {(chosen.length > 0 || archivedShown.length > 0) && (
        // The rows chosen: Done on all of them at once, or the choice cleared. In the Archived
        // view: Remove for good, on the rows chosen, else on every one shown.
        <div
          role="toolbar"
          aria-label={LIFECYCLE.choiceLabel}
          data-choice={chosen.length > 0 ? '' : undefined}
          className="flex min-h-(--bar-h) shrink-0 items-center gap-2 border-(--glass-line) border-t px-3 py-1 text-sm"
        >
          <span className="min-w-0 flex-1 truncate font-semibold tabular-nums">
            {chosen.length > 0 ? LIFECYCLE.selected(chosen.length) : null}
          </span>
          {archivedShown.length > 0 && (
            <Button
              size="sm"
              variant="destructive"
              className="h-7 pointer-coarse:h-11"
              data-remove-for-good-button=""
              onClick={() => setForGood(removalTargets(chosen, archivedShown, isArchived))}
            >
              <Trash2 aria-hidden="true" />{' '}
              {chosen.length > 0
                ? REMOVE_FOR_GOOD.actionMany(
                    removalTargets(chosen, archivedShown, isArchived).length,
                  )
                : REMOVE_FOR_GOOD.allShown(archivedShown.length)}
            </Button>
          )}
          {view.filters.quick !== 'archived' && (
            <Button
              size="sm"
              className="h-7 pointer-coarse:h-11"
              aria-keyshortcuts="e"
              onClick={() => doneWith(undefined)}
            >
              <Archive aria-hidden="true" /> {LIFECYCLE.doneMany(chosen.length)}
            </Button>
          )}
          {chosen.length > 0 && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={LIFECYCLE.clearSelection}
              title={LIFECYCLE.clearSelection}
              onClick={() => setChosen([])}
            >
              <X aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </nav>
  );
  const listOut = columnSlot && !listInPage ? createPortal(nav, columnSlot) : null;

  // A session open: its bar is the page's header.
  const barOpen = Boolean(id && current && look);
  // The bar's menu entries, in the dropdown at a desk and in the sheet on a phone.
  const barMenuBody = (of: HostedSession) => (
    <BarMenuEntries
      session={of}
      ctx={{
        daemon,
        open: true,
        chosen: chosen.includes(of.id),
        unseen: false,
        activityOpen: panelOpen,
        full,
        list: listState,
        view: paneView,
        groups: groupsOf(of),
        teams: teamChoices([of], teams),
        phoneFit,
      }}
      actions={actions}
      startRename={(s) => {
        keepFocus.current = true;
        setBarMenu(null);
        setBarRenaming(s.id);
      }}
      selection={selected}
      asShown={asShown}
      viewsAbove={phone}
      controlsInBar={controlsInBar}
    />
  );
  const box = (
    <section
      ref={boxRef}
      aria-label={current ? hostedTitle(current) : TERMINAL.noneOpen}
      className={cn(
        // A container: the bar fits what it shows to the pane's width (the list beside it takes
        // a part of the window). Clipped, not hidden: a control taking the focus never scrolls it.
        // Flush with the bar's edges and the window's: no margin, no frame, no corners.
        '@container/pane flex min-h-0 min-w-0 flex-1 flex-col overflow-clip',
        !id && !home && 'max-md:hidden',
        // On a phone the Sessions page is the list, full width: no home pane over it.
        !id && 'phone:hidden',
        home && 'max-md:order-first max-md:max-h-[60%] max-md:flex-none',
        full &&
          'fixed inset-0 z-50 bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
      )}
    >
      {id && current && look ? (
        <>
          {/* The bar is the page's while a session is open (docs/web.md, "The header"): one row, in
              line with the list's, never wrapped, a toolbar and one Tab stop. What a person reaches for
              all day is in it; copying, Full window and Stop are in its menu and the palette. Its
              labels and the context's figures show as the pane's width allows (container queries, never
              the focus or a hover), the marks that may go wrap out of sight. The title takes the room
              its text needs first: the facts after it take only what is left, then the marks and the
              context's share give way before it is cut with an ellipsis. On a narrow window the
              buttons whose actions its "more" menu offers fold into it (lib/header.ts). */}
          <div
            data-terminal-bar=""
            role="toolbar"
            aria-label={TERMINAL.bar}
            {...BAR_KEYS}
            className="bar gap-x-1.5 px-1.5 phone:px-1"
          >
            {!full && (
              // On a phone, Back leads to the page whose header has it.
              <HeaderToggle className="size-7 shrink-0 text-glass-ink-soft hover:text-glass-ink max-md:hidden pointer-coarse:size-11" />
            )}
            <BarBack
              name={TERMINAL.back}
              className={cn(!phone && 'md:hidden', full && 'hidden')}
              data-phone-keep=""
              onBack={() => go(null, false)}
            />
            <StateMark state={stateOf(current)} label={look.label} className="mx-1" />
            {/* On a phone the bar keeps Back, this and its one menu (app.css). */}
            <div data-phone-keep="" className="contents">
              {barRenaming === current.id ? (
                <RenameField
                  className="min-w-24 flex-1 @max-xl/pane:min-w-[45%]"
                  title={current.title ?? ''}
                  placeholder={automaticTitle(current)}
                  onDone={(next, how) => {
                    setBarRenaming(null);
                    if (next !== null) actions.rename(current, next.trim() || null);
                    // Saved or put back from the keyboard: the keys go back to the terminal.
                    if (how !== 'blur') terminal.current?.focus();
                  }}
                />
              ) : (
                <>
                  <BarTitle
                    switcher={switcherInBar}
                    title={hostedTitle(current)}
                    icon={current.icon}
                    seed={current.claudeSessionId ?? current.id}
                  />
                  {/* While the terminal has the focus, this names the key that leaves it, in place of
                      the details: the same box, so nothing in the bar moves as the focus comes and
                      goes (a click that blurs the terminal lands where it was aimed). */}
                  <span
                    data-terminal-line=""
                    title={
                      barCan?.place === 'elsewhere'
                        ? (barCan.type ?? undefined)
                        : shortPath(current.cwd)
                    }
                    // Its length asks for no room: it takes what the title and the rest leave, and
                    // shows only where that is enough to read. The empty first item holds the line
                    // it wraps out of sight from.
                    className="flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden pl-1 contain-inline-size before:h-4 before:w-0"
                  >
                    <span
                      className={cn(
                        'fact min-w-[8rem] flex-1 truncate [&_kbd]:h-4 [&_kbd]:bg-fill',
                        look.needsYou && 'text-waiting-ink',
                      )}
                    >
                      <span
                        data-terminal-state=""
                        // Working, in the green that holds as text.
                        className={cn(
                          barIdle && 'sr-only',
                          current.state === 'running' &&
                            current.status === 'busy' &&
                            'text-(--icon-green)',
                        )}
                      >
                        {barCan?.place === 'elsewhere'
                          ? barCan.short
                          : barState(current, now, limits)}
                        {' · '}
                      </span>
                      {focused && !screenless && kind.terminal ? (
                        <>
                          <span className="pointer-coarse:hidden">
                            <Keys keys={['Control+\\']} mac={mac} /> {TERMINAL.leaveKey}
                          </span>
                          <span className="pointer-fine:hidden">{barDetails}</span>
                        </>
                      ) : (
                        barDetails
                      )}
                    </span>
                  </span>
                </>
              )}
              {/* At a desk the button that opens its panel says what it runs in. */}
              <KindMark session={current} className="hidden phone:inline-flex" />
            </div>
            {/* The marks that may go: one line, those that do not fit wrap out of sight. */}
            <div
              data-bar-facts=""
              className="flex max-h-6 min-w-0 flex-[0_100_auto] flex-wrap items-center gap-x-2 overflow-hidden empty:hidden"
            >
              {doing?.browser && <BrowserBadge compact={!wide} />}
              <StateMarks
                sessionId={current.state === 'running' ? current.claudeSessionId : null}
              />
              <AutoAcceptMark auto={current.autoAccept} />
              <KeepAwakeMark label={keepAwakeMark(current, limits)} className="px-1" />
              <WakeUpMark session={current} now={now} wide className="px-1" />
              <HeavyMark heavy={current.heavy} className="px-1" />
            </div>
            {/* Kept: what it scheduled for itself, with its Cancel. */}
            <SelfControlLine
              session={current}
              onCancel={() => actions.cancelSelf(current)}
              pending={cancelSelfControl.isPending}
              words="@max-3xl/pane:hidden"
              className="shrink-0"
            />
            {/* Kept: a button (it opens the answers waiting), then the cache and the context. */}
            <AnswersMark count={current.answersWaiting} sessionId={current.claudeSessionId} />
            <ThreadMark session={current} sessions={sessions} />
            <TeamMark session={current} sessions={sessions} teams={teams} />
            <CacheMark cache={current.cache} minutes="alive" focusable className="px-1" />
            <ContextMeter
              context={current.context}
              wide
              now={now}
              // Under 576 px of pane it goes before the title is cut.
              className="@max-xl/pane:hidden px-1 max-sm:hidden"
              parts={{ window: '@max-3xl/pane:hidden', ago: '@max-6xl/pane:hidden' }}
            />
            {restart?.interrupted && (
              // Cut off in the middle of a turn by a forced restart: one click asks it to go on.
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    data-continue=""
                    className="pointer-coarse:h-11 max-sm:hidden"
                    disabled={!daemon || continueHosted.isPending}
                    onClick={() => actions.continueSession(current)}
                  >
                    <Play aria-hidden="true" />
                    <span className="@max-6xl/pane:sr-only">{LIFECYCLE.continue}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="max-w-72">{LIFECYCLE.interruptedNote}</TooltipContent>
              </Tooltip>
            )}
            {chat && current.claudeSessionId && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-chat-find-open=""
                    aria-keyshortcuts="s"
                    // In the menu too, so a narrow pane gives its room to the title.
                    className="@max-xl/pane:hidden pointer-coarse:size-11 max-sm:hidden"
                    aria-label={CHAT.find.action}
                    onClick={() => actions.show(current, 'find')}
                  >
                    <Search aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{CHAT.find.action} (S)</TooltipContent>
              </Tooltip>
            )}
            <SdkControls session={current} daemon={daemon} />
            {!kind.terminal && (
              // Where the terminal would be offered: what it runs in instead.
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-sdk-panel-toggle=""
                    aria-expanded={sdkPanel === current.id}
                    aria-keyshortcuts="t"
                    className="pointer-coarse:size-11 max-sm:hidden"
                    aria-label={RUNS_IN.sdk}
                    onClick={() => showView(current, sdkPanel === current.id ? 'chat' : 'terminal')}
                  >
                    <MessageSquareCode aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{RUNS_IN.sdk} (T)</TooltipContent>
              </Tooltip>
            )}
            {activityShown && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-activity-toggle=""
                    aria-pressed={panelOpen}
                    aria-keyshortcuts="a"
                    className="@max-md/pane:hidden pointer-coarse:size-11 max-sm:hidden"
                    aria-label={PANEL.title}
                    onClick={() => setPanelOpen(!panelOpen)}
                  >
                    <ActivityIcon aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{PANEL.toggle} (A)</TooltipContent>
              </Tooltip>
            )}
            {full && (
              // The way back, while the terminal has the whole window; the way there is in the menu.
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-keyshortcuts="f"
                    className="pointer-coarse:size-11"
                    aria-label={TERMINAL.leaveFullWindow}
                    onClick={() => setFull(false)}
                  >
                    <Minimize2 aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{TERMINAL.leaveFullWindow} (F)</TooltipContent>
              </Tooltip>
            )}
            {/* Right before the menu, 6 px from it, as in the header of a session's page: the switch
                stands still between the views. */}
            <PaneSwitch
              view={paneView}
              onView={setPaneView}
              onOverview={current.claudeSessionId ? () => openOverview(current) : null}
              terminal={kind.terminal}
              inToolbar
            />
            {phone ? (
              // On a phone the bar's one menu is a sheet holding the views and the session's
              // actions (docs/web.md, "On a phone").
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-phone-keep=""
                  data-session-menu=""
                  aria-haspopup="dialog"
                  aria-expanded={barMenu === current.id}
                  className="pointer-coarse:size-11"
                  aria-label={`${hostedTitle(current)}: ${PHONE.sessionMenu}`}
                  onClick={() => {
                    setSelected(terminal.current?.hasSelection() ?? false);
                    setBarMenu(current.id);
                  }}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
                <SheetMenu
                  open={barMenu === current.id}
                  onOpenChange={(open) => setBarMenu(open ? current.id : null)}
                  label={hostedTitle(current)}
                >
                  <SheetEntries<SessionView>
                    heading={PHONE.views}
                    entries={viewEntries(
                      paneView,
                      Boolean(current.claudeSessionId),
                      noTerminal(current),
                    )}
                    run={(view) =>
                      view === 'overview' ? openOverview(current) : showView(current, view)
                    }
                  />
                  <TeamSheet session={current} sessions={sessions} teams={teams} />
                  <ThreadEntries session={current} sessions={sessions} />
                  {barMenuBody(current)}
                </SheetMenu>
              </>
            ) : (
              <DropdownMenu
                open={barMenu === current.id}
                onOpenChange={(open) => {
                  setBarMenu(open ? current.id : null);
                  if (!open) return;
                  setSelected(terminal.current?.hasSelection() ?? false);
                  // Drawn and wide enough to show: a container query hides it (sdk-controls.tsx).
                  const controls = document.querySelector('[data-sdk-controls]:enabled');
                  setControlsInBar((controls?.getClientRects().length ?? 0) > 0);
                }}
              >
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
                  className="min-w-56 max-w-[min(22rem,calc(100vw-1rem))]"
                  onCloseAutoFocus={(event) => {
                    // Rename's field, or a dialog an entry opened, keeps the focus.
                    const active = document.activeElement;
                    const away =
                      active && active !== document.body && !active.closest('[role="menu"]');
                    if (!keepFocus.current && !away) return;
                    keepFocus.current = false;
                    event.preventDefault();
                  }}
                >
                  {barMenuBody(current)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <NoticeStrip sessionId={current.claudeSessionId} className="mx-2 mt-2" />
          <HeavyNotice
            sessionId={current.claudeSessionId}
            heavy={current.heavy}
            compact
            className="mx-2 mt-2"
          />
          {forScreen && (
            <div
              role="status"
              data-screen-shown=""
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1 text-sm"
            >
              <span className="min-w-0 flex-1">
                {CHAT.screen.opened(screenFor?.name ?? null, screenFor?.auto === true)}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPaneView('chat');
                  window.setTimeout(() => chatInput.current?.focus(), 50);
                }}
              >
                {CHAT.screen.back}
              </Button>
            </div>
          )}
          {kept?.id === current.id && (
            <div
              role="alert"
              data-kind-kept=""
              className="flex items-center gap-3 border-b py-1 pr-1 pl-3 text-sm"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{kept.why}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground pointer-coarse:size-11"
                aria-label={RUNS_IN.closeRefusal}
                onClick={() => setKept(null)}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          )}
          {!kind.terminal && sdkPanel === current.id && (
            <SdkPanel
              session={current}
              daemon={daemon}
              onContinue={() => actions.continueIn(current, 'terminal')}
              onClose={() => {
                setSdkPanel(null);
                chatInput.current?.focus();
              }}
              className="mx-2 mt-2"
            />
          )}
          {!chat && <ColdNotice session={current} />}
          <div className="flex min-h-0 min-w-0 flex-1">
            {/* The terminal stays under the chat with its size, screen and scroll, and says no size
                of its own there (lib/terminal-size.ts). A session without one mounts none. */}
            <div className="relative flex min-h-0 min-w-0 flex-1">
              {kind.terminal && (
                <div
                  className={cn('flex min-h-0 min-w-0 flex-1', chat && 'invisible')}
                  inert={chat}
                >
                  <PartBoundary name={ERRORS.parts.terminal} resetKey={id} className="m-2 flex-1">
                    <TerminalView
                      ref={terminal}
                      sessionId={id}
                      className="min-w-0"
                      autoFocus={focusOnAttach && !chat}
                      hidden={paneKnown ? chat : null}
                      onSession={hear}
                      onLeave={leave}
                      onFocusChange={setFocused}
                      elsewhere={current.liveElsewhere === true}
                      where={current.liveWhere}
                      replies={() => replies.data?.replies.map((r) => r.text) ?? []}
                      copyPrefs={() => ({ mode: asShown ? 'shown' : 'clean', format: copyFormat })}
                      onCopyKey={copyKey}
                      asleep={current.state === 'running' ? null : sleepFacts(current, now, limits)}
                      bringBack={isArchived(current) ? () => actions.bringBack(current) : null}
                      leftAsleep={wakeOnOpen.leftAsleep}
                    />
                  </PartBoundary>
                </div>
              )}
              {chat && (
                <PartBoundary
                  name={ERRORS.parts.chat}
                  resetKey={current.claudeSessionId}
                  className="absolute inset-2"
                >
                  <Suspense fallback={null}>
                    <ChatView
                      // Each session its own view: what is sent, put back and written in the box.
                      key={current.id}
                      className="absolute inset-0"
                      sessionId={current.claudeSessionId}
                      hosted={current}
                      daemon={daemon}
                      status={current.state === 'running' ? (current.status ?? null) : null}
                      cwd={current.cwd}
                      doing={doing?.words ?? null}
                      inputRef={chatInput}
                      onTerminal={kind.terminal ? showForScreen : undefined}
                      find={findAsk}
                      bringBack={isArchived(current) ? () => actions.bringBack(current) : null}
                      leftAsleep={wakeOnOpen.leftAsleep ? wakeOnOpen.wakeNow : null}
                      wake={() => wakeSession(current)}
                    />
                  </Suspense>
                </PartBoundary>
              )}
            </div>
            <ActivityDock
              open={panelOpen}
              onOpenChange={setPanelOpen}
              docked={docked}
              bottom={!wide}
              sessionId={current.claudeSessionId}
              cwd={current.cwd}
              title={hostedTitle(current)}
            />
          </div>
        </>
      ) : id && list.data && !known ? (
        // Removed only when this page saw it listed; an id it never held was not found.
        <EmptyState
          icon={sawSession(id) ? Trash2 : SearchX}
          title={sawSession(id) ? TERMINAL.removedTitle : TERMINAL.notFoundTitle}
          className="m-auto border-0 bg-transparent"
        >
          <p>{sawSession(id) ? TERMINAL.removedBody : TERMINAL.notFoundBody}</p>
        </EmptyState>
      ) : id ? (
        <div className="grid flex-1 place-items-center">
          <Skeleton className="h-6 w-48" />
        </div>
      ) : home ? (
        <Suspense fallback={null}>
          <HomePane intro={noneHosted ? intro : undefined} />
        </Suspense>
      ) : (
        intro
      )}
    </section>
  );

  const dialogs = (
    <>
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
          arrive(s.id);
          go(s.id, true);
        }}
      />
      <HerdrDialog open={herdrOpen} onOpenChange={setHerdrOpen} />
      <IconPickerHost />
      <CompactDialog
        session={compactFor}
        onOpenChange={(open) => !open && setCompactFor(null)}
        onCompact={(s, focus) => {
          setCompactFor(null);
          compactHosted.mutate(
            { id: s.id, focus },
            {
              onSuccess: () => toast.success(COMPACT_NOW.sent(hostedTitle(s))),
              onError: fail(COMPACT_NOW.failed),
            },
          );
        }}
      />
      <OfferSessionActions
        session={current ?? null}
        ctx={{
          daemon,
          open: true,
          chosen: current ? chosen.includes(current.id) : false,
          unseen: false,
          activityOpen: panelOpen,
          full,
          list: listState,
          view: paneView,
          groups: current ? groupsOf(current) : undefined,
          teams: current ? teamChoices([current], teams) : undefined,
          phoneFit,
        }}
        actions={actions}
        startRename={(s) => setBarRenaming(s.id)}
      />
      <DoneDialog
        sessions={doneFor}
        onOpenChange={(open) => !open && setDoneFor(null)}
        onArchive={(targets) => {
          setDoneFor(null);
          archive(targets, true);
        }}
      />
      <CopyPanel
        open={copyOpen && Boolean(id)}
        onOpenChange={setCopyOpen}
        replies={replies.data?.replies}
        error={replies.error ? replies.error.message : null}
        format={copyFormat}
        onFormat={setCopyFormat}
        bottom={!wide}
        returnFocus={() =>
          copyFromTerminal.current
            ? document.querySelector<HTMLElement>('[data-terminal] .xterm-helper-textarea')
            : null
        }
      />
      <AlertDialog open={accepting !== null} onOpenChange={(open) => !open && setAccepting(null)}>
        <AlertDialogContent data-auto-accept-confirm="">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {accepting ? AUTO.confirmTitle(hostedTitle(accepting.session)) : ''}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {AUTO.confirmBody(acceptWords, settings?.autoAcceptWaitSeconds ?? 20)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{AUTO.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (accepting) void switchAccept(accepting.session, true, accepting.via);
              }}
            >
              {AUTO.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing ? TERMINAL.removeTitle(hostedTitle(removing)) : ''}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removeWords(removing).body}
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
                setRemoved(target.id);
                remove.mutate(target.id, {
                  onSuccess: () => {
                    if (target.id === id) go(null, false);
                    focusNext([target.id]);
                  },
                  onError: (error) => {
                    setRemoved(null);
                    fail(`${TERMINAL.remove}: ${hostedTitle(target)}`)(error);
                  },
                });
              }}
            >
              {TERMINAL.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  if (listOnly) {
    return (
      <>
        {listOut}
        {dialogs}
      </>
    );
  }
  return (
    // On a phone the bar at the bottom takes its part of the height (--phone-bar, app.css).
    <div className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]">
      <PageTitle
        title={current ? `${hostedTitle(current)} – ${SESSIONS_PAGE}` : SESSIONS_PAGE}
        waiting={list.data ? needs : null}
      />
      {/* With a session open its bar is the page's header (one row, docs/web.md "The header"):
          the sidebar's toggle, the session's title (the switcher's button while the column's list
          is out of sight) and its actions. On a phone with none open the list's bar is. New session
          is in the list's bar, and on a phone in the switcher's foot too. */}
      {!barOpen && !headInList && (
        <AppHeader>
          <h1
            data-page-name=""
            tabIndex={-1}
            className="truncate font-semibold text-sm outline-none"
          >
            {SESSIONS_PAGE}
          </h1>
        </AppHeader>
      )}
      {/* Over the page, not above it: the terminal's box keeps its size while the server
          restarts, so the session is not resized by a banner. */}
      <div className="relative z-30 h-0 shrink-0">
        <div className="pointer-events-none absolute inset-x-0 top-0 [&_p]:shadow-lg"></div>
      </div>

      <div
        id="main"
        tabIndex={-1}
        className={cn('flex min-h-0 flex-1 outline-none', listInPage && home && 'max-md:flex-col')}
      >
        {listInPage && nav}
        {box}
      </div>

      {listOut}
      {dialogs}
    </div>
  );
}

/**
 * The bar's title, the page's h1: the icon the owner chose, if any, and the session's title. While
 * the column's list is out of sight it is the session switcher's button, so the row holds one title
 * (docs/web.md, "The header").
 */
function BarTitle({
  switcher,
  title,
  icon,
  seed,
}: {
  switcher: boolean;
  title: string;
  icon: SwitcherCurrent['icon'];
  seed: string;
}) {
  const mark = icon ? <IconMark icon={icon} label={title} seed={seed} size="line" /> : null;
  const words = 'min-w-0 truncate font-semibold text-sm';
  if (!switcher) {
    return (
      <>
        {mark}
        <h1 data-terminal-title="" title={title} className={cn(words, 'phone:flex-1')}>
          {title}
        </h1>
      </>
    );
  }
  return (
    <h1 className="flex min-w-0 phone:flex-1">
      <SessionSwitcher
        current={{ title, icon, seed }}
        className="h-7 min-w-0 gap-1.5 px-1.5 text-foreground hover:text-foreground"
      >
        {mark}
        <span data-terminal-title="" className={words}>
          {title}
        </span>
      </SessionSwitcher>
    </h1>
  );
}
