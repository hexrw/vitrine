// The Sessions page's menus for a session (docs/web.md, "Where an action lives"): the row's (one
// per list, opened by a right-click, the menu key, Shift+F10, a long press or the row's "more"
// button), the menu for several rows chosen at once, and the terminal bar's. What each offers is
// lib/session-menu.ts; every entry runs the page's own function for it (SessionListActions), the
// one its key or button runs.
import { AUTO_ACCEPT_LABEL } from '@shared/auto-accept-words';
import type { AutoAcceptVia, HostedSession, SessionDefaultView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Activity,
  AlarmClockCheck,
  AlarmClockOff,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Bell,
  BellPlus,
  Bot,
  ChevronsDownUp,
  CircleStop,
  ClipboardCopy,
  ClipboardType,
  Coffee,
  Copy,
  Cpu,
  Crown,
  Ellipsis,
  Eye,
  FastForward,
  FileCode,
  FilePlus,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  FoldVertical,
  Infinity as InfinityIcon,
  Keyboard,
  LayoutGrid,
  type LucideIcon,
  Maximize2,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareCode,
  MessageSquareReply,
  MoonStar,
  Network,
  PanelLeftClose,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  ScanText,
  Search,
  Send,
  Shapes,
  ShieldCheck,
  ShieldQuestion,
  ShieldX,
  Smartphone,
  Split,
  Square,
  SquareArrowOutUpRight,
  SquareCheck,
  SquareTerminal,
  TextQuote,
  Ticket,
  TimerReset,
  Trash2,
  Undo2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { answersQuery } from '@/api/answers';
import { settingsQuery } from '@/api/queries';
import { MenuEntries, RowMenu, type RowMenuControl } from '@/components/row-menu';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { sendNowPlan } from '@/lib/answers';
import { ROW_MENU } from '@/lib/glossary-menus';
import { LIFECYCLE } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { SWITCH_TO } from '@/lib/kind-switch';
import { menuIn } from '@/lib/modes';
import { resumeCommand } from '@/lib/names';
import { keyHint, type MenuEntry } from '@/lib/row-menu';
import type { GroupChoices } from '@/lib/session-groups';
import {
  type BarAction,
  barMenu,
  type ChoiceAction,
  choiceMenu,
  type DrawnAction,
  flatEntries,
  type HeadingAction,
  type HeadingMenuTarget,
  headingMenu,
  type SessionAction,
  type SessionMenuContext,
  sessionMenu,
  withMore,
} from '@/lib/session-menu';
import type { TeamChoices } from '@/lib/team';
import { openAsk } from '../ask/ask-store';
import { openBranch } from '../branch/branch-store';
import { openFresh } from '../fresh/fresh-store';
import { openIconPicker } from '../icons/picker-host';
import { useSessionInbox } from '../inbox/inbox-mark';
import { openLong } from '../long/long-store';
import { useBackToNormal } from '../long/use-long-mode';
import { useLongPause } from '../long/use-pause';
import { useOfferActions } from '../palette/page-actions';
import { openRemind } from '../reminders/remind-store';
import { isPairedDevice } from '../remote/caller';
import { useKeepGoing } from '../session/stopped-early';
import { useCarryOnAction } from '../session/use-carry-on';
import { runOpen, useOpenWith } from '../session/use-open-with';
import { onMac } from '../shortcuts/keys-view';
import { copyText } from './clipboard';
import { toggleFit } from './phone-fit-store';
import type { SessionListActions } from './session-list';
import { type RowView, useRowFacts } from './use-row-facts';
import { useChosenControls, useLastModel, useSdkControl } from './use-sdk-control';

export const SESSION_ICONS: Partial<Record<DrawnAction, LucideIcon>> = {
  more: Ellipsis,
  byItself: Bot,
  open: SquareTerminal,
  focus: Keyboard,
  showChat: MessageSquare,
  activity: Activity,
  showTerminal: SquareTerminal,
  openElsewhere: SquareArrowOutUpRight,
  openTab: SquareArrowOutUpRight,
  openEditor: FileCode,
  openTerminal: SquareTerminal,
  openFiles: FolderOpen,
  notices: Bell,
  full: Maximize2,
  fitPhone: Smartphone,
  list: PanelLeftClose,
  find: Search,
  sessionPage: LayoutGrid,
  project: FolderKanban,
  answer: MessageSquareReply,
  sendAnswers: Send,
  wake: Play,
  stop: Square,
  interrupt: CircleStop,
  continue: Play,
  keepGoing: FastForward,
  compact: FoldVertical,
  startFresh: FilePlus,
  wakeUpNow: AlarmClockCheck,
  cancelWakeUp: AlarmClockOff,
  cancelSelf: Undo2,
  carryOn: MoonStar,
  keepAwake: Coffee,
  limitCarryOn: TimerReset,
  autoAccept: ShieldCheck,
  declineAway: ShieldX,
  makeLong: InfinityIcon,
  backToNormal: Undo2,
  pauseLong: Pause,
  goOnLong: Play,
  setMode: ShieldQuestion,
  setModel: Cpu,
  withoutTerminal: MessageSquareCode,
  inTerminal: SquareTerminal,
  rename: Pencil,
  changeIcon: Shapes,
  newHere: Plus,
  branch: Split,
  ask: MessageCircleQuestion,
  remind: BellPlus,
  makeRoutine: Repeat,
  moveToGroup: FolderInput,
  newGroup: FolderPlus,
  leaveGroup: FolderOutput,
  team: Users,
  addToTeam: UserPlus,
  newTeam: Users,
  makeLead: Crown,
  leaveTeam: UserMinus,
  showOnMap: Network,
  openTeam: Users,
  choose: SquareCheck,
  markRead: Eye,
  done: Archive,
  bringBack: ArchiveRestore,
  copy: Copy,
  copyReply: ClipboardCopy,
  copyPlain: ClipboardType,
  copyPieces: TextQuote,
  copyShown: ScanText,
  copyId: Copy,
  copyResume: SquareTerminal,
  copyPath: FolderOpen,
  removeForGood: Trash2,
  remove: Trash2,
};

const CHOICE_ICONS: Partial<Record<ChoiceAction, LucideIcon>> = {
  wakeAll: Play,
  stopAll: Square,
  doneAll: Archive,
  bringBackAll: ArchiveRestore,
  removeForGoodAll: Trash2,
  moveToGroup: FolderInput,
  newGroup: FolderPlus,
  leaveGroup: FolderOutput,
  team: Users,
  addToTeam: UserPlus,
  newTeam: Users,
  leaveTeam: UserMinus,
  leaveOut: SquareCheck,
};

const HEADING_ICONS: Partial<Record<HeadingAction, LucideIcon>> = {
  fold: ChevronsDownUp,
  newHere: Plus,
  newGroup: FolderPlus,
  openProject: FolderKanban,
  openTickets: Ticket,
  changeIcon: Shapes,
  rename: Pencil,
  moveUp: ArrowUp,
  moveDown: ArrowDown,
  remove: Trash2,
  teamOfGroup: Users,
  openTeam: Users,
  newInTeam: Plus,
  renameTeam: Pencil,
  messageTeam: MessageSquare,
  pauseTeam: Pause,
  goOnTeam: Play,
  endTeam: CircleStop,
};

/**
 * What runs an entry for a session: the page's own function for it. `startRename` puts the title
 * in a field where the menu was opened (the row, or the bar).
 */
export function useSessionRunner(
  actions: SessionListActions,
  startRename: (session: HostedSession) => void,
  via: AutoAcceptVia,
) {
  const navigate = useNavigate();
  const carryOn = useCarryOnAction();
  const keepGoing = useKeepGoing();
  const control = useSdkControl();
  const backToNormal = useBackToNormal();
  const pauseLong = useLongPause();
  return (s: HostedSession, id: SessionAction | BarAction, arg?: string): void => {
    switch (id) {
      case 'open':
        actions.show(s, null);
        return;
      case 'focus':
        actions.show(s, 'type');
        return;
      case 'showChat':
        actions.view(s, 'chat');
        return;
      case 'showTerminal':
        actions.view(s, 'terminal');
        return;
      case 'notices':
        if (s.claudeSessionId)
          void navigate({ to: '/inbox', search: { session: s.claudeSessionId } });
        return;
      case 'openTab':
        window.open(`/sessions/${encodeURIComponent(s.id)}`, '_blank', 'noopener');
        return;
      case 'openEditor':
      case 'openTerminal':
      case 'openFiles':
        runOpen(s.id, id);
        return;
      case 'full':
        actions.show(s, 'full');
        return;
      case 'fitPhone':
        toggleFit(s.id);
        return;
      case 'list':
        actions.show(s, 'list');
        return;
      case 'find':
        actions.show(s, 'find');
        return;
      case 'activity':
        actions.show(s, 'activity');
        return;
      case 'answer':
        actions.show(s, 'answer');
        return;
      case 'copyPieces':
        actions.show(s, 'copy');
        return;
      case 'sessionPage':
        if (s.claudeSessionId) void navigate({ to: '/s/$id', params: { id: s.claudeSessionId } });
        return;
      case 'project':
        if (s.project) void navigate({ to: '/p/$id', params: { id: s.project.id } });
        return;
      case 'sendAnswers':
        actions.sendAnswers(s);
        return;
      case 'wake':
        actions.wake(s);
        return;
      case 'stop':
        actions.stop([s]);
        return;
      case 'interrupt':
        actions.interrupt(s);
        return;
      case 'continue':
        actions.continueSession(s);
        return;
      case 'keepGoing':
        keepGoing.run(s);
        return;
      case 'compact':
        actions.compact(s);
        return;
      case 'startFresh':
        openFresh({ ref: s.id, title: hostedTitle(s), session: s });
        return;
      case 'wakeUpNow':
        actions.wakeUp(s, 'now');
        return;
      case 'cancelWakeUp':
        actions.wakeUp(s, 'cancel');
        return;
      case 'cancelSelf':
        actions.cancelSelf(s);
        return;
      case 'carryOn':
        if (s.carryOn?.state === 'held') carryOn.run(s.carryOn.id);
        return;
      case 'keepAwake':
        actions.keepAwake(s, s.keepAwake !== true);
        return;
      case 'limitCarryOn':
        actions.limitCarryOn(s, s.limitCarryOn !== true);
        return;
      case 'autoAccept':
        // While the setting accepts nothing, the way to it: a switch would do nothing.
        if (s.autoAccept?.kinds === 'nothing') {
          void navigate({ to: '/settings', search: { q: AUTO_ACCEPT_LABEL } });
        } else actions.autoAccept(s, s.autoAccept?.switch !== true, via);
        return;
      case 'declineAway':
        actions.declineAway(s, s.declinedWhenAway !== true);
        return;
      case 'setMode':
        if (arg) control(s, 'mode', arg);
        return;
      case 'setModel':
        if (arg) control(s, 'model', arg);
        return;
      case 'withoutTerminal':
      case 'inTerminal':
        actions.continueIn(s, SWITCH_TO[id]);
        return;
      case 'rename':
        startRename(s);
        return;
      case 'changeIcon':
        if (s.claudeSessionId) {
          openIconPicker({
            kind: 'session',
            id: s.claudeSessionId,
            label: hostedTitle(s),
            seed: s.claudeSessionId,
            icon: s.icon ?? null,
          });
        }
        return;
      case 'newHere':
        actions.newSession({ project: s.project?.id ?? null, folder: s.cwd });
        return;
      case 'branch':
        openBranch({ ref: s.id, title: hostedTitle(s), session: s, point: null });
        return;
      case 'makeLong':
        openLong({ ref: s.id, title: hostedTitle(s) });
        return;
      case 'backToNormal':
        backToNormal(s.id, hostedTitle(s));
        return;
      case 'pauseLong':
      case 'goOnLong':
        pauseLong(s.id, hostedTitle(s), id === 'pauseLong');
        return;
      case 'ask':
        openAsk({ ref: s.id, title: hostedTitle(s), session: s });
        return;
      case 'remind':
        openRemind({ hostedId: s.id, sessionTitle: hostedTitle(s) });
        return;
      case 'makeRoutine':
        if (s.claudeSessionId)
          void navigate({ to: '/routines', search: { new: true, from: s.claudeSessionId } });
        return;
      case 'moveToGroup':
        if (arg) actions.moveToGroup([s], arg);
        return;
      case 'leaveGroup':
        actions.moveToGroup([s], null);
        return;
      case 'newGroup':
        actions.newGroup([s]);
        return;
      case 'addToTeam':
        if (arg) actions.addToTeam([s], arg);
        return;
      case 'newTeam':
        actions.newTeam([s]);
        return;
      case 'makeLead':
        actions.makeLead(s);
        return;
      case 'leaveTeam':
        actions.leaveTeam([s]);
        return;
      case 'showOnMap':
        void navigate({ to: '/map', search: { to: `s:${s.id}` } });
        return;
      case 'openTeam':
        if (s.team) actions.openTeam(s.team.id);
        return;
      case 'choose':
        actions.choose(s, 'toggle');
        return;
      case 'markRead':
        actions.markRead(s);
        return;
      case 'done':
        actions.done(s);
        return;
      case 'bringBack':
        actions.bringBack(s);
        return;
      case 'copyReply':
        actions.copyReply(s, 'markdown');
        return;
      case 'copyPlain':
        actions.copyReply(s, 'plain');
        return;
      case 'copyShown':
        actions.copySelection();
        return;
      case 'asShown':
        actions.setAsShown();
        return;
      case 'copyId':
        copyText(s.claudeSessionId ?? s.id, ROW_MENU.what.id);
        return;
      case 'copyResume':
        if (s.claudeSessionId) {
          copyText(resumeCommand({ id: s.claudeSessionId, cwd: s.cwd }), ROW_MENU.what.resume);
        }
        return;
      case 'copyPath':
        copyText(s.cwd, ROW_MENU.what.path);
        return;
      case 'removeForGood':
        actions.removeForGood([s]);
        return;
      case 'remove':
        actions.remove(s);
        return;
    }
  };
}

/**
 * Whether its answers can go now, read when its menu opens: null while not known, true, or why
 * not.
 */
function useSendNow(s: HostedSession): true | string | null {
  const now = useNow();
  const waiting = (s.answersWaiting ?? 0) > 0;
  const { data } = useQuery({
    ...answersQuery(s.claudeSessionId),
    enabled: waiting && s.claudeSessionId !== null,
  });
  if (!waiting || !data) return null;
  const target = data.session ?? data.items[0]?.session;
  if (!target) return null;
  return sendNowPlan(target, now) ? true : ROW_MENU.notHere;
}

/** What a session's entries go by for its kind, beside its record. */
function useKindContext(
  session: HostedSession | null,
): Pick<
  SessionMenuContext,
  'away' | 'chosenControls' | 'lastModel' | 'notices' | 'openWith' | 'sdkOn'
> {
  const sdkOn = useQuery(settingsQuery).data?.settings.sdkSessions === true;
  return {
    away: isPairedDevice(),
    chosenControls: useChosenControls(session?.id),
    lastModel: useLastModel(session),
    notices: useSessionInbox(session?.claudeSessionId)?.unread,
    openWith: useOpenWith(),
    sdkOn,
  };
}

/** One session's entries, as its row's menu or the bar's shows them. */
function SingleEntries({
  session,
  ctx,
  run,
  bar,
  about,
}: {
  session: HostedSession;
  ctx: SessionMenuContext;
  run: (s: HostedSession, id: SessionAction | BarAction, arg?: string) => void;
  bar?: { selection: boolean; asShown: boolean; viewsAbove?: boolean; controlsInBar?: boolean };
  /** What the row knows, said above the entries (RowEntries). */
  about?: readonly string[];
}) {
  const sendNow = useSendNow(session);
  const modes = useMode();
  const full = { ...ctx, ...useKindContext(session), sendNow };
  // The simple mode leaves some out (lib/modes.ts MENUS); the rare ones go under More,
  // how it goes on with nobody there under On its own.
  const entries = withMore(
    menuIn<MenuEntry<BarAction>>(
      bar ? barMenu(session, { ...full, ...bar }) : sessionMenu(session, full),
      'session',
      modes.ctx,
    ),
  );
  return (
    <MenuEntries<DrawnAction>
      entries={entries}
      run={(id, arg) => {
        if (id !== 'more' && id !== 'byItself') run(session, id, arg);
      }}
      icons={SESSION_ICONS}
      about={about}
    />
  );
}

/**
 * A row's entries. Under a finger, which has no hover and no focus to show the row's tooltip, what
 * it says comes first.
 */
function RowEntries({
  view,
  ...entries
}: {
  session: HostedSession;
  ctx: SessionMenuContext;
  run: (s: HostedSession, id: SessionAction | BarAction, arg?: string) => void;
  view: RowView;
}) {
  const { details } = useRowFacts(entries.session, view);
  const phone = usePhoneLayout();
  const finger = phone || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  return <SingleEntries {...entries} about={finger ? details : undefined} />;
}

export interface SessionMenuProps {
  menu: RowMenuControl<HostedSession>;
  /** Every session the list shows, to find the rows chosen. */
  shown: readonly HostedSession[];
  chosen: readonly string[];
  daemon: boolean;
  selected: string | null;
  /** How the open session's view stands: its Activity panel, full window. */
  openView?: { activity: boolean; full: boolean; list?: 'shown' | 'hidden' | null };
  /** The view the pane shows, chat or terminal: each row's menu offers the other. */
  paneView?: SessionDefaultView;
  isUnseen: (s: HostedSession) => boolean;
  actions: SessionListActions;
  startRename: (s: HostedSession) => void;
  /** The groups the rows can move to (lib/session-groups.ts); absent: none offered. */
  groupsFor?: (sessions: readonly HostedSession[]) => GroupChoices | undefined;
  /** The teams they can go into (lib/team.ts); absent, or without an answer: none offered. */
  teamsFor?: (sessions: readonly HostedSession[]) => TeamChoices | undefined;
  /** How the list shows a row, for what the row knows about its session. */
  viewOf: (s: HostedSession) => RowView;
}

/**
 * The list's menu: for the row it opened on, or for every row chosen when it opened on one of
 * several chosen ("3 chosen").
 */
export function SessionRowMenu({
  menu,
  shown,
  chosen,
  daemon,
  selected,
  openView,
  paneView,
  isUnseen,
  actions,
  startRename,
  groupsFor,
  teamsFor,
  viewOf,
}: SessionMenuProps) {
  const modes = useMode();
  const run = useSessionRunner(actions, startRename, 'row');
  return (
    <RowMenu
      menu={menu}
      label={(s) =>
        chosen.length > 1 && chosen.includes(s.id)
          ? ROW_MENU.menuForMany(chosen.length)
          : ROW_MENU.menuFor(hostedTitle(s))
      }
    >
      {(opened) => {
        // As the list has it now: a menu left open follows the session's changes.
        const s = shown.find((x) => x.id === opened.id) ?? opened;
        if (chosen.length > 1 && chosen.includes(s.id)) {
          const many = shown.filter((x) => chosen.includes(x.id));
          return (
            <MenuEntries<ChoiceAction>
              heading={LIFECYCLE.selected(many.length)}
              entries={menuIn(
                choiceMenu(many, {
                  daemon,
                  groups: groupsFor?.(many),
                  teams: teamsFor?.(many),
                  away: isPairedDevice(),
                }),
                'choice',
                modes.ctx,
              )}
              icons={CHOICE_ICONS}
              run={(id, arg) => runChoice(actions, s, many, id, arg)}
            />
          );
        }
        const open = s.id === selected;
        return (
          <RowEntries
            session={s}
            view={viewOf(s)}
            run={run}
            ctx={{
              daemon,
              open,
              chosen: chosen.includes(s.id),
              unseen: isUnseen(s),
              activityOpen: open ? openView?.activity : false,
              full: open ? openView?.full : false,
              list: openView?.list ?? null,
              view: paneView,
              groups: groupsFor?.([s]),
              teams: teamsFor?.([s]),
            }}
          />
        );
      }}
    </RowMenu>
  );
}

function runChoice(
  actions: SessionListActions,
  at: HostedSession,
  many: readonly HostedSession[],
  id: ChoiceAction,
  arg?: string,
): void {
  const live = many.filter((s) => s.archivedAt == null);
  switch (id) {
    case 'moveToGroup':
      if (arg) actions.moveToGroup(many, arg);
      return;
    case 'leaveGroup':
      actions.moveToGroup(many, null);
      return;
    case 'newGroup':
      actions.newGroup(many);
      return;
    case 'addToTeam':
      if (arg) actions.addToTeam(live, arg);
      return;
    case 'newTeam':
      actions.newTeam(live);
      return;
    case 'leaveTeam':
      actions.leaveTeam(many);
      return;
    case 'wakeAll':
      for (const s of live) if (s.state !== 'running' && !s.liveElsewhere) actions.wake(s);
      return;
    case 'stopAll':
      actions.stop(live);
      return;
    case 'keepAwakeAll': {
      const on = !live.every((s) => s.keepAwake === true);
      for (const s of live) if ((s.keepAwake === true) !== on) actions.keepAwake(s, on);
      return;
    }
    case 'doneAll':
      actions.doneMany(live);
      return;
    case 'bringBackAll':
      actions.bringBackMany(many.filter((s) => s.archivedAt != null));
      return;
    case 'removeForGoodAll':
      actions.removeForGood(many.filter((s) => s.archivedAt != null));
      return;
    case 'leaveOut':
      actions.choose(at, 'toggle');
      return;
    case 'clear':
      actions.clearChoice();
      return;
  }
}

/** The terminal bar's menu for the open session: the row's entries, and the bar's copy settings. */
export function BarMenuEntries({
  session,
  ctx,
  actions,
  startRename,
  selection,
  asShown,
  viewsAbove = false,
  controlsInBar = false,
}: {
  session: HostedSession;
  ctx: SessionMenuContext;
  actions: SessionListActions;
  startRename: (s: HostedSession) => void;
  selection: boolean;
  asShown: boolean;
  /** The sheet lists the session's views over these entries: none repeats one. */
  viewsAbove?: boolean;
  /** The bar shows its Mode and Model button: the menu leaves the two out. */
  controlsInBar?: boolean;
}) {
  const run = useSessionRunner(actions, startRename, 'bar');
  return (
    <SingleEntries
      session={session}
      ctx={ctx}
      run={run}
      bar={{ selection, asShown, viewsAbove, controlsInBar }}
    />
  );
}

/**
 * Offers the open session's entries to the palette while it shows: the same names, keys and
 * functions as its menus.
 */
export function OfferSessionActions({
  session,
  ctx,
  actions,
  startRename,
}: {
  session: HostedSession | null;
  ctx: SessionMenuContext;
  actions: SessionListActions;
  startRename: (s: HostedSession) => void;
}) {
  const run = useSessionRunner(actions, startRename, 'palette');
  const kind = useKindContext(session);
  const modes = useMode();
  const mac = onMac();
  useOfferActions(
    session
      ? {
          title: hostedTitle(session),
          // A submenu's entries each on their own ("Copy: Last reply", "Move to group: Release").
          actions: flatEntries(
            menuIn(sessionMenu(session, { ...ctx, ...kind }), 'session', modes.ctx),
          ).map((entry) => ({
            id: entry.arg ? `${entry.id}:${entry.arg}` : entry.id,
            label: entry.label,
            hint: keyHint(entry, mac),
            disabled: entry.disabled ?? null,
            checked: entry.checked,
            note: entry.note ?? null,
            run: () => run(session, entry.id, entry.arg),
          })),
        }
      : null,
  );
  return null;
}

/**
 * The menu of the list's headings (a right-click on one, the menu key, its "more" button): a
 * project's, a team's or a group's (lib/session-menu.ts, headingMenu). `run` is the list's own function for
 * each entry, the one its button or key runs.
 */
export function HeadingRowMenu<T>({
  menu,
  of,
  label,
  run,
}: {
  menu: RowMenuControl<T>;
  of: (target: T) => HeadingMenuTarget;
  label: (target: T) => string;
  run: (target: T, id: HeadingAction) => void;
}) {
  const modes = useMode();
  return (
    <RowMenu menu={menu} label={label}>
      {(target) => (
        <MenuEntries<HeadingAction>
          entries={menuIn(headingMenu(of(target)), 'heading', modes.ctx)}
          icons={HEADING_ICONS}
          run={(id) => run(target, id)}
        />
      )}
    </RowMenu>
  );
}
