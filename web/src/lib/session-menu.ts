// What the Sessions page offers for a session, as plain data: its row's menu (right-click, the
// menu key, Shift+F10, a long press, the row's "more" button), the terminal bar's menu for the
// open one, and the palette's actions for it. The menu for several rows chosen at once too.
// Which entries show follows what makes sense for the session's kind; which are disabled follows
// what holds right now, with the reason. features/terminal/session-menu.tsx runs them.
import { coldSend } from '@shared/cold-send';
import { compactBlock } from '@shared/compact-now';
import type {
  HostedSession,
  LongWord,
  Session,
  SessionDefaultView,
  TeamPause,
} from '@shared/types';
import { coldWords } from './context';
import { isHttpUrl } from './files';
import { ago } from './format';
import { MAP_PAGE, ONLY_ON_MAC, REMOVE_FOR_GOOD } from './glossary';
import { PANEL } from './glossary-activity';
import { BOX, CHAT } from './glossary-chat';
import { ROW_MENU } from './glossary-menus';
import { TEAM } from './glossary-team';
import {
  AFTER_SLEEP,
  ASK,
  AUTO,
  BRANCH,
  COMPACT_NOW,
  COPY,
  FRESH,
  GROUPS,
  LIFECYCLE,
  LONG,
  PHONE_FIT,
  SELF_CONTROL,
  STOPPED_EARLY,
  TERMINAL,
  WAKE_UP,
} from './glossary-terminal';
import { hostedLook } from './hosted';
import { type SwitchAction, switchEntry } from './kind-switch';
import { endsOf, isArchived } from './lifecycle';
import { type OpenAction, type OpenWith, openEntries } from './open-with';
import type { MenuEntry } from './row-menu';
import { type ChosenControls, sdkControls } from './sdk-controls';
import { continueEntry, type SessionCan, sessionCan } from './session-can';
import type { GroupChoices } from './session-groups';
import { noTerminal, paneOf, removeWords } from './session-kind';
import { type TeamChoices, type TeamWorkAction, teamWork } from './team';
import { nextWakeUp, wakeUpActs } from './wake-ups';

/** Its type, long-living or short-living (docs/long-living.md). */
export type LongAction = 'makeLong' | 'backToNormal' | 'pauseLong' | 'goOnLong';

export type SessionAction =
  | 'open'
  | 'focus'
  | 'showChat'
  | 'showTerminal'
  | 'find'
  | 'openElsewhere'
  | 'openTab'
  | OpenAction
  | 'notices'
  | 'activity'
  | 'full'
  | 'list'
  | 'sessionPage'
  | 'showOnMap'
  | 'project'
  | 'answer'
  | 'sendAnswers'
  | 'wake'
  | 'stop'
  | 'interrupt'
  | 'continue'
  | 'keepGoing'
  | 'compact'
  | 'startFresh'
  | 'wakeUpNow'
  | 'cancelWakeUp'
  | 'cancelSelf'
  | 'carryOn'
  | 'remind'
  | 'makeRoutine'
  | 'keepAwake'
  | 'limitCarryOn'
  | 'autoAccept'
  | 'declineAway'
  | LongAction
  | 'setMode'
  | 'setModel'
  | SwitchAction
  | 'rename'
  | 'changeIcon'
  | 'newHere'
  | 'branch'
  | 'ask'
  | 'moveToGroup'
  | 'newGroup'
  | 'leaveGroup'
  | TeamAction
  | 'openTeam'
  | 'choose'
  | 'markRead'
  | 'done'
  | 'bringBack'
  | 'copy'
  | 'copyReply'
  | 'copyPieces'
  | 'copyId'
  | 'copyResume'
  | 'copyPath'
  | 'removeForGood'
  | 'remove'
  | 'fitPhone';

export interface SessionMenuContext {
  /** Without the daemon nothing can be woken or stopped. */
  daemon: boolean;
  /** It is the session open on the page (its terminal shows). */
  open: boolean;
  /** The Activity panel shows, for the open session. */
  activityOpen?: boolean;
  /** Full window, for the open session. */
  full?: boolean;
  /**
   * The list of sessions beside the pane: shown or hidden (the page's L); absent where the page
   * has no list beside the pane (a phone).
   */
  list?: 'shown' | 'hidden' | null;
  /** The view the pane shows, chat or terminal (the page's switch): the menu offers the other. */
  view?: SessionDefaultView;
  /** It is among the rows chosen for Done on several. */
  chosen: boolean;
  /** Something happened since the owner last looked. */
  unseen: boolean;
  /** Unread notices about it in the Inbox: the bell on its row, and the way to them. */
  notices?: number;
  /**
   * Whether its answers can be sent now: null while not known (the entry is offered), else why
   * not ("Vitrine does not run it"), or true.
   */
  sendNow?: true | string | null;
  /** The groups of its project it can move to (lib/session-groups.ts); absent: none offered. */
  groups?: GroupChoices;
  /** The teams it can go into, and what its own offers (lib/team.ts); absent: teams are off. */
  teams?: TeamChoices;
  /** The page's clock, for the wake-up's time in its entry. */
  now?: number;
  /**
   * Fit to this phone (lib/phone-fit.ts): given on a paired device for the open session, whether
   * its terminal is fitted now; the entry shows while the terminal is in view and running.
   */
  phoneFit?: { fitted: boolean } | null;
  /** This page is a paired device's: what only the Mac may do is left out, or says so. */
  away?: boolean;
  /** Sessions can run through the Agent SDK (the setting sdkSessions). */
  sdkOn?: boolean;
  /** The mode and model chosen here that the session has not said yet (lib/sdk-controls.ts). */
  chosenControls?: ChosenControls;
  /** The model of its newest reply, until it says one itself. */
  lastModel?: string | null;
  /** In the desktop app: the programs its folder can be opened in. */
  openWith?: OpenWith | null;
}

/** Brought over and never run here: no screen, no reply to copy, nothing to type into. */
export const screenless = (s: Pick<HostedSession, 'state' | 'startedAt'>): boolean =>
  s.state !== 'running' && s.startedAt === null;

/** Remind me…: a reminder for the owner linked to the session, in its row's menu and its page's. */
const REMIND_ENTRY: MenuEntry<'remind'> = {
  id: 'remind',
  label: ROW_MENU.remind,
  group: 'organise',
};

/** Make a routine from this…: New routine filled in from the session, in both menus too. */
const ROUTINE_ENTRY: MenuEntry<'makeRoutine'> = {
  id: 'makeRoutine',
  label: ROW_MENU.makeRoutine,
  group: 'organise',
};

/** The row's menu for one session, in its state. */
export function sessionMenu(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction>[] {
  const running = s.state === 'running';
  const archived = isArchived(s);
  const noScreen = screenless(s);
  const look = hostedLook(s);
  const removal = removeWords(s);
  const can = sessionCan({ hosted: s, daemon: ctx.daemon });
  const copyWords = ctx.away ? ROW_MENU.onMac : ROW_MENU;
  const entries: (MenuEntry<SessionAction> | null)[] = [
    // open and view
    ctx.open && running
      ? { id: 'focus', label: ROW_MENU.typeHere, group: 'open', shortcut: 'terminals.focus' }
      : { id: 'open', label: ROW_MENU.open, group: 'open', keys: ['Enter'] },
    viewEntry(paneOf(s, ctx.view ?? 'chat'), noTerminal(s)),
    // The open session's conversation, the whole transcript read back from its end.
    ctx.open && s.claudeSessionId
      ? { id: 'find', label: CHAT.find.action, group: 'open', shortcut: 'terminals.find' }
      : null,
    noScreen
      ? null
      : {
          id: 'full',
          label: ctx.open && ctx.full ? TERMINAL.leaveFullWindow : TERMINAL.fullWindow,
          name: TERMINAL.fullWindow,
          group: 'open',
          shortcut: 'terminals.full',
        },
    // On a paired device, the terminal at the phone's size or back at the Mac's (docs/remote.md).
    ctx.open && ctx.phoneFit && running && paneOf(s, ctx.view ?? 'chat') === 'terminal'
      ? {
          id: 'fitPhone',
          label: ctx.phoneFit.fitted ? PHONE_FIT.back : PHONE_FIT.fit,
          name: PHONE_FIT.fit,
          group: 'open',
        }
      : null,
    ctx.list
      ? {
          id: 'list',
          label: ctx.list === 'hidden' ? TERMINAL.showList : TERMINAL.hideList,
          name: TERMINAL.listName,
          group: 'open',
          shortcut: 'terminals.list',
        }
      : null,
    ctx.notices ? { id: 'notices', label: ROW_MENU.notices(ctx.notices), group: 'open' } : null,
    {
      id: 'activity',
      label: PANEL.title,
      group: 'open',
      shortcut: 'terminals.activity',
      checked: ctx.open ? ctx.activityOpen === true : false,
    },
    openElsewhere(s, ctx),
    // what it waits on
    look.needsYou
      ? { id: 'answer', label: ROW_MENU.answer, group: 'answer', note: ROW_MENU.answerNote }
      : null,
    (s.answersWaiting ?? 0) > 0
      ? {
          id: 'sendAnswers',
          label: ROW_MENU.sendAnswers,
          group: 'answer',
          disabled: typeof ctx.sendNow === 'string' ? ctx.sendNow : null,
        }
      : null,
    // its state
    running
      ? {
          id: 'stop',
          label: TERMINAL.stop,
          group: 'state',
          disabled: ctx.daemon ? null : ROW_MENU.noDaemon,
        }
      : can.wake
        ? { id: 'wake', label: TERMINAL.wake, group: 'state', disabled: can.wake.disabled }
        : null,
    // Only while Claude works: Esc, as the chat's box's Interrupt.
    running && s.status === 'busy'
      ? {
          id: 'interrupt',
          label: BOX.interrupt,
          group: 'state',
          shortcut: 'terminals.interrupt',
          disabled: ctx.daemon ? null : ROW_MENU.noDaemon,
        }
      : null,
    running && s.cutBusy
      ? {
          id: 'continue',
          label: LIFECYCLE.continue,
          group: 'state',
          note: LIFECYCLE.interruptedNote,
          disabled: ctx.daemon ? null : ROW_MENU.noDaemon,
        }
      : null,
    archived ? null : keepGoingEntry(s, ctx),
    archived || noScreen ? null : compactEntry(s),
    freshEntry(s, ctx),
    cancelSelfEntry(s),
    ...wakeUpEntries(s, ctx),
    carryOnEntry(s, ctx),
    archived
      ? null
      : {
          id: 'keepAwake',
          label: LIFECYCLE.keepAwake,
          group: 'state',
          about: LIFECYCLE.keepAwakeAbout,
          checked: s.keepAwake === true,
        },
    // An older server has no such switch.
    archived || s.limitCarryOn === undefined
      ? null
      : {
          id: 'limitCarryOn',
          label: WAKE_UP.carryOnSwitch,
          group: 'state',
          note: WAKE_UP.carryOnSwitchAbout,
          checked: s.limitCarryOn,
        },
    archived ? null : autoAcceptEntry(s, ctx.away === true),
    archived ? null : declineAwayEntry(s, ctx.away === true),
    // Undefined from a server that does not know them.
    archived || s.long === undefined ? null : longEntry(s.long !== null, ctx.away === true),
    archived ? null : longPauseEntry(s.long?.state),
    // Through the Agent SDK: its permission mode and its model, as its header's menus.
    ...(archived
      ? []
      : sdkControls(s, {
          daemon: ctx.daemon,
          away: ctx.away,
          chosen: ctx.chosenControls,
          lastModel: ctx.lastModel,
        }).map((c) => c.entry)),
    // The same Claude session back in a terminal; the way out of one is in Open elsewhere.
    archived || !noTerminal(s) || ctx.away ? null : switchEntry(s, ctx),
    // organise
    { id: 'rename', label: TERMINAL.rename, group: 'organise', shortcut: 'terminals.rename' },
    // Its icon belongs to its Claude session, which a record not started yet does not have.
    {
      id: 'changeIcon',
      label: ROW_MENU.changeIcon,
      group: 'organise',
      disabled: s.claudeSessionId ? null : ROW_MENU.noClaudeSession,
    },
    REMIND_ENTRY,
    { ...ROUTINE_ENTRY, disabled: s.claudeSessionId ? null : ROW_MENU.noClaudeSession },
    { id: 'newHere', label: TERMINAL.newHere, group: 'organise' },
    // A copy of its conversation as a session of its own; the dialog asks for its name.
    {
      id: 'branch',
      label: BRANCH.action,
      group: 'organise',
      disabled: !ctx.daemon
        ? ROW_MENU.noDaemon
        : s.claudeSessionId
          ? null
          : ROW_MENU.noClaudeSession,
    },
    // A question answered by a copy that is never saved; it needs no session daemon.
    {
      id: 'ask',
      label: ASK.action,
      group: 'organise',
      disabled: s.claudeSessionId ? null : ROW_MENU.noClaudeSession,
    },
    ...groupEntries(ctx.groups),
    ...teamEntries(ctx.teams, archived),
    ctx.unseen ? { id: 'markRead', label: ROW_MENU.markRead, group: 'organise' } : null,
    {
      id: 'choose',
      label: ctx.chosen ? LIFECYCLE.unchooseRow : LIFECYCLE.chooseRowShort,
      name: LIFECYCLE.chooseRowShort,
      group: 'organise',
      shortcut: 'terminals.choose',
    },
    archived
      ? { id: 'bringBack', label: LIFECYCLE.bringBack, group: 'organise' }
      : {
          id: 'done',
          label: LIFECYCLE.done,
          group: 'organise',
          shortcut: 'terminals.done',
          note: LIFECYCLE.doneNote,
        },
    // copy: one entry, its ways in a submenu (the last reply first; its key Y and the bar's own
    // button reach it in one step)
    // In the organise group: a separator fewer, as the menu is near the window's height.
    {
      id: 'copy',
      label: ROW_MENU.copyMenu,
      group: 'organise',
      sub: [
        {
          id: 'copyReply',
          label: COPY.inMenu.lastReply,
          name: COPY.lastReply,
          group: 'copy',
          shortcut: 'terminals.copyReply',
          disabled: noScreen ? ROW_MENU.neverRan : null,
        },
        {
          id: 'copyPieces',
          label: COPY.inMenu.pieces,
          name: COPY.pieces,
          group: 'copy',
          shortcut: 'terminals.copyPieces',
          disabled: noScreen ? ROW_MENU.neverRan : null,
        },
        { id: 'copyId', label: ROW_MENU.copyIn.id, name: ROW_MENU.copyId, group: 'copy' },
        {
          id: 'copyResume',
          label: copyWords.copyIn.resume,
          name: copyWords.copyResume,
          group: 'copy',
          disabled: s.claudeSessionId ? null : ROW_MENU.noClaudeSession,
        },
        {
          id: 'copyPath',
          label: copyWords.copyIn.path,
          name: copyWords.copyPath,
          group: 'copy',
        },
      ],
    },
    // destructive, last: Remove terminal takes the terminal (removeWords: what it does for one
    // without); then, behind a separator of its own,
    // an archived one can go for good, with all Vitrine holds of it
    { id: 'remove', label: removal.entry, group: 'danger', note: removal.note },
    archived && !ctx.away
      ? {
          id: 'removeForGood',
          label: REMOVE_FOR_GOOD.entry,
          name: REMOVE_FOR_GOOD.action,
          group: 'erase',
          note: REMOVE_FOR_GOOD.entryNote,
        }
      : null,
  ];
  return entries.filter((e): e is MenuEntry<SessionAction> => e !== null);
}

type GroupAction = 'moveToGroup' | 'newGroup' | 'leaveGroup';

/**
 * Moving rows between their project's groups, wherever the list is grouped by project (groups
 * show only there): Move to group, a submenu of the groups they may go to, New group… (so a group
 * is found from a row, where a person looks) and, for a row in a group, Out of the group. Disabled,
 * saying why, for rows chosen in different projects.
 */
export function groupEntries(groups: GroupChoices | undefined): MenuEntry<GroupAction>[] {
  if (!groups?.shown) return [];
  const sub: MenuEntry<GroupAction>[] = [
    ...groups.to.map(
      (g): MenuEntry<GroupAction> => ({
        id: 'moveToGroup',
        arg: g.id,
        label: g.name,
        group: 'organise',
      }),
    ),
    { id: 'newGroup', label: GROUPS.newGroup, group: 'organise' },
  ];
  if (groups.inGroup) sub.push({ id: 'leaveGroup', label: GROUPS.leave, group: 'organise' });
  return [
    { id: 'moveToGroup', label: GROUPS.moveTo, group: 'organise', disabled: groups.off, sub },
  ];
}

type TeamAction = 'team' | 'addToTeam' | 'newTeam' | 'makeLead' | 'leaveTeam';

/**
 * Teams, for one row or several (docs/teams.md), in one submenu as the groups are, since the menu is
 * near the window's height: the teams they may go to and New team…; for one in a team, Make lead
 * unless it leads, and Take out of team. The simple mode, which makes no teams, has the last alone.
 * What is archived does no work, so it goes into none and leads none.
 */
export function teamEntries(
  teams: TeamChoices | undefined,
  archived = false,
): MenuEntry<TeamAction>[] {
  if (!teams) return [];
  const sub: MenuEntry<TeamAction>[] = [];
  if (!archived) {
    for (const t of teams.to) {
      sub.push({ id: 'addToTeam', arg: t.id, label: t.name, group: 'organise' });
    }
    sub.push({ id: 'newTeam', label: TEAM.newTeam, group: 'organise' });
    if (teams.canLead) sub.push({ id: 'makeLead', label: TEAM.makeLead, group: 'organise' });
  }
  if (teams.inTeam) sub.push({ id: 'leaveTeam', label: TEAM.takeOut, group: 'organise' });
  if (sub.length === 0) return [];
  const label = teams.inTeam ? TEAM.team : TEAM.addTo;
  return [{ id: 'team', label, group: 'organise', sub }];
}

/**
 * The entries as the palette lists them: a submenu's entries each on their own, its name before
 * theirs ("Copy: Last reply", "Move to group: Release"), with the argument they run with.
 */
export function flatEntries<Id extends string>(entries: readonly MenuEntry<Id>[]): MenuEntry<Id>[] {
  return entries.flatMap((e) =>
    e.sub
      ? e.sub.map((s) => ({
          ...s,
          label: `${e.label}: ${s.label}`,
          disabled: e.disabled ?? s.disabled,
        }))
      : [e],
  );
}

/**
 * The places a session opens in other than here, in one submenu (the menu is near the window's
 * height): a new tab, its session page (once its Claude session is known), its project's page, its
 * team's, in the desktop app its folder in the person's own programs (lib/open-with.ts) and, for one in a
 * terminal, the same Claude session without it (lib/kind-switch.ts).
 */
function openElsewhere(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction> {
  const sub: (MenuEntry<SessionAction> | null)[] = [
    { id: 'openTab', label: ROW_MENU.openIn.tab, name: ROW_MENU.openTab, group: 'open' },
    s.claudeSessionId
      ? {
          id: 'sessionPage',
          label: ROW_MENU.openIn.page,
          name: TERMINAL.openSessionPage,
          group: 'open',
          // The bar's Overview: the same page, the session's third view.
          shortcut: 'terminals.overview',
        }
      : null,
    s.project
      ? { id: 'project', label: ROW_MENU.openIn.project, name: ROW_MENU.openProject, group: 'open' }
      : null,
    isArchived(s)
      ? null
      : { id: 'showOnMap', label: MAP_PAGE, name: ROW_MENU.showOnMap, group: 'open' },
    ctx.teams?.in
      ? { id: 'openTeam', label: TEAM.openInMenu, name: TEAM.open, group: 'open' }
      : null,
    ...openEntries(ctx.openWith),
    isArchived(s) || noTerminal(s) || ctx.away ? null : switchEntry(s, ctx),
  ];
  return {
    id: 'openElsewhere',
    label: ROW_MENU.openElsewhere,
    group: 'open',
    sub: sub.filter((e): e is MenuEntry<SessionAction> => e !== null),
  };
}

/**
 * The other view of the same session: Show the chat, or Show the terminal (the T key); disabled
 * with why for a session that has no terminal (lib/session-kind.ts).
 */
function viewEntry(shown: SessionDefaultView, why: string | null): MenuEntry<SessionAction> {
  return shown === 'chat'
    ? {
        id: 'showTerminal',
        label: CHAT.showTerminal,
        name: CHAT.views,
        group: 'open',
        shortcut: 'terminals.view',
        ...(why ? { disabled: why } : {}),
      }
    : {
        id: 'showChat',
        label: CHAT.showChat,
        name: CHAT.views,
        group: 'open',
        shortcut: 'terminals.view',
      };
}

/**
 * The session's own switch, "Accept prompts by itself" (Settings, Permission prompts): absent
 * from a server that does not send it; while the setting accepts nothing, not a switch but the
 * way to that setting, saying so (a switch would be kept and do nothing); ticked and disabled when
 * the setting covers every session without the switch. A paired device cannot turn it (`away`).
 */
function autoAcceptEntry(s: HostedSession, away: boolean): MenuEntry<SessionAction> | null {
  const auto = s.autoAccept;
  if (!auto) return null;
  if (auto.kinds === 'nothing') {
    return {
      id: 'autoAccept',
      label: AUTO.switchLabel,
      group: 'state',
      note: AUTO.switchOff,
      disabled: away ? ONLY_ON_MAC : null,
    };
  }
  const all = auto.scope !== 'switched';
  return {
    id: 'autoAccept',
    label: AUTO.switchLabel,
    group: 'state',
    checked: all || auto.switch,
    disabled: away ? ONLY_ON_MAC : all ? AUTO.switchAll : null,
  };
}

/** Make long-living…, which a paired device cannot, or Make short-living, which it can. */
const longEntry = (long: boolean, away: boolean): MenuEntry<LongAction> =>
  long
    ? { id: 'backToNormal', label: LONG.makeShort, group: 'state', note: LONG.makeShortNote }
    : {
        id: 'makeLong',
        label: LONG.make,
        group: 'state',
        note: LONG.makeNote,
        disabled: away ? ONLY_ON_MAC : null,
      };

/**
 * "Decline prompts while I am away" for this session: a switch while the setting is on, and nothing
 * while it is off, since a session cannot be the only one.
 */
function declineAwayEntry(s: HostedSession, away: boolean): MenuEntry<SessionAction> | null {
  if (typeof s.declinedWhenAway !== 'boolean') return null;
  return {
    id: 'declineAway',
    label: AUTO.declineLabel,
    group: 'state',
    checked: s.declinedWhenAway,
    disabled: away ? ONLY_ON_MAC : null,
  };
}

/**
 * Pause, or Go on once it is paused or stopped, from a phone too. None before the server's clock
 * first looked at the session, nor from a server without one.
 */
const longPauseEntry = (state: LongWord | null | undefined): MenuEntry<LongAction> | null =>
  !state
    ? null
    : state === 'paused' || state === 'stopped'
      ? { id: 'goOnLong', label: LONG.goOn, group: 'state' }
      : { id: 'pauseLong', label: LONG.pause, group: 'state', note: LONG.pauseNote };

/**
 * Cancel for the sleep or the archive it asked for itself (docs/sessions.md, "A session ends
 * itself"), named for which; none when it asked for neither.
 */
function cancelSelfEntry(s: HostedSession): MenuEntry<SessionAction> | null {
  const asked = s.selfControl;
  if (!asked) return null;
  return {
    id: 'cancelSelf',
    label: SELF_CONTROL.cancel[asked.action],
    group: 'state',
    note: asked.why,
  };
}

/**
 * Its next wake-up (docs/scheduling.md): Wake now types its note at once, whatever the caps, or
 * starts its branch, whatever the session does; Cancel takes it back. None when it has none.
 */
function wakeUpEntries(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction>[] {
  const w = nextWakeUp(s);
  if (!w) return [];
  const running = s.state === 'running';
  const busy = running && s.status === 'busy';
  const waits = running && s.status === 'waiting';
  // Neither touches the session itself, whatever it does now.
  const branch = w.as === 'branch' || w.as === 'start';
  const acts = wakeUpActs(w, ctx.now ?? Date.now());
  return [
    {
      id: 'wakeUpNow',
      label: acts.now,
      group: 'state',
      note: acts.note,
      disabled: !ctx.daemon
        ? ROW_MENU.noDaemon
        : branch
          ? null
          : s.liveElsewhere
            ? TERMINAL.elsewhereRow
            : busy
              ? (WAKE_UP.why.working ?? null)
              : waits
                ? (WAKE_UP.why['waits-on-you'] ?? null)
                : null,
    },
    {
      id: 'cancelWakeUp',
      label: acts.cancel,
      name: WAKE_UP.cancelName,
      group: 'state',
    },
  ];
}

/** Keep going, for one that may have stopped before the end, with what the prompt costs when cold. */
function keepGoingEntry(
  s: HostedSession,
  ctx: SessionMenuContext,
): MenuEntry<SessionAction> | null {
  if (!s.stoppedEarly) return null;
  const cold = coldSend(s, ctx.now ?? Date.now());
  return {
    id: 'keepGoing',
    label: STOPPED_EARLY.keepGoing,
    group: 'state',
    note: [STOPPED_EARLY.note, cold.confirm ? coldWords(cold) : null].filter(Boolean).join('. '),
    disabled: ctx.daemon ? null : ROW_MENU.noDaemon,
  };
}

/**
 * Its carry-on held after the Mac slept (docs/scheduling.md, "After the Mac slept"): Carry on types
 * the prompt once, whatever the cache and the caps, as the session page's button does; disabled
 * when the press would be refused. None when it has none held.
 */
function carryOnEntry(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction> | null {
  if (s.carryOn?.state !== 'held') return null;
  return { id: 'carryOn', label: AFTER_SLEEP.carryOn, group: 'state', ...carryOnState(s, ctx) };
}

/** Carry on's note, and why the press would be refused now (the route's own refusals). */
function carryOnState(
  s: Pick<HostedSession, 'state' | 'status' | 'liveElsewhere'>,
  ctx: Pick<SessionMenuContext, 'daemon'>,
): { note: string; disabled: string | null } {
  const running = s.state === 'running';
  return {
    note: AFTER_SLEEP.carryOnNote,
    disabled: !ctx.daemon
      ? ROW_MENU.noDaemon
      : s.liveElsewhere
        ? TERMINAL.elsewhereRow
        : running && s.status === 'busy'
          ? (WAKE_UP.why.working ?? null)
          : running && s.status === 'waiting'
            ? (WAKE_UP.why['waits-on-you'] ?? null)
            : null,
  };
}

/**
 * Start fresh from the handoff (docs/compaction.md): for a session that wrote one, an archived one
 * too, since it is only read. None from a server that does not say.
 */
function freshEntry(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction> | null {
  if (!s.handoffAt) return null;
  return {
    id: 'startFresh',
    label: FRESH.action,
    group: 'state',
    note: FRESH.note(ago(s.handoffAt, ctx.now ?? Date.now())),
    disabled: ctx.daemon ? null : ROW_MENU.noDaemon,
  };
}

/** Compact: offered for a session that ran here, disabled with the reason when not now. */
function compactEntry(s: HostedSession): MenuEntry<SessionAction> {
  const blocked = compactBlock(s, false);
  return {
    id: 'compact',
    label: COMPACT_NOW.action,
    group: 'state',
    disabled: blocked ? COMPACT_NOW.blocked[blocked] : null,
  };
}

export type BarAction = SessionAction | 'copyPlain' | 'copyShown' | 'asShown';

/** The entries that open one of the session's three views, by another name than the views' list. */
const VIEW_ENTRIES: ReadonlySet<string> = new Set<SessionAction>([
  'showChat',
  'showTerminal',
  'sessionPage',
]);

/** Without them, for a phone's sheet, whose first entries are Overview, Chat and Terminal. */
function withoutViews(entries: readonly MenuEntry<BarAction>[]): MenuEntry<BarAction>[] {
  return entries
    .filter((e) => !VIEW_ENTRIES.has(e.id))
    .map((e) => (e.sub ? { ...e, sub: e.sub.filter((x) => !VIEW_ENTRIES.has(x.id)) } : e));
}

/**
 * The terminal bar's menu for the open session: the row's entries, and what copying from its
 * terminal adds (the last reply as plain text, the selection as shown, how selections copy).
 * `viewsAbove`: the views are listed over it (a phone's sheet), so no entry repeats one.
 * `controlsInBar`: the bar shows its Mode and Model button beside it, which does both.
 */
export function barMenu(
  s: HostedSession,
  ctx: SessionMenuContext & {
    selection: boolean;
    asShown: boolean;
    viewsAbove?: boolean;
    controlsInBar?: boolean;
  },
): MenuEntry<BarAction>[] {
  const all: MenuEntry<BarAction>[] = sessionMenu(s, { ...ctx, open: true }).filter(
    (e) => !(ctx.controlsInBar && (e.id === 'setMode' || e.id === 'setModel')),
  );
  const entries = ctx.viewsAbove ? withoutViews(all) : all;
  if (screenless(s)) return entries;
  // Copying as shown is the terminal's own: disabled with why where there is none.
  const why = noTerminal(s);
  // Into its Copy submenu, after a piece of a reply.
  return entries.map((e) => {
    if (e.id !== 'copy' || !e.sub) return e;
    const sub: MenuEntry<BarAction>[] = [...e.sub];
    const at = sub.findIndex((x) => x.id === 'copyPieces');
    sub.splice(
      at + 1,
      0,
      {
        id: 'copyPlain',
        label: COPY.inMenu.plain,
        name: COPY.lastReplyAs('plain'),
        group: 'copy',
      },
      {
        id: 'copyShown',
        label: COPY.inMenu.shown,
        name: COPY.shownSelection,
        group: 'copy',
        shortcut: 'terminals.copyShown',
        disabled: why ?? (ctx.selection ? null : ROW_MENU.noSelection),
      },
      {
        id: 'asShown',
        label: COPY.asShownDefault,
        group: 'copy',
        checked: ctx.asShown,
        ...(why ? { disabled: why } : {}),
      },
    );
    return { ...e, sub };
  });
}

/** What a session's menu draws: its actions, and the two submenus that run none themselves. */
export type DrawnAction = BarAction | 'more' | 'byItself';

/**
 * What a person rarely needs from a session's menu, in any state. The menu keeps them under More, so
 * that what is done often, and the entries a session's state brings, have room (it is near the
 * window's height). None of them is what the session waits on, and how it goes on with nobody there has
 * a submenu of its own (BY_ITSELF). The palette lists them on their own.
 */
const RARELY: ReadonlySet<string> = new Set<SessionAction>([
  // L and ⌘B.
  'list',
  // Once, if ever: a session picks its own icon; the session's page has it.
  'changeIcon',
  // The palette's Remind me, the Routines page, New session and the + of a group's heading.
  'remind',
  'makeRoutine',
  'newHere',
  // X and a ⌘ click.
  'choose',
]);

/**
 * How a session goes on with nobody there: set once and then left, and all of one kind, so one
 * submenu holds them. What acts on it now (Pause, Keep awake, Interrupt) stays beside it.
 */
const BY_ITSELF: ReadonlySet<string> = new Set<SessionAction>([
  'limitCarryOn',
  'autoAccept',
  'declineAway',
  'makeLong',
  'backToNormal',
]);

/** Those entries under On its own, where the first of them stood. A single one stays an entry. */
function withByItself(entries: readonly MenuEntry<BarAction>[]): MenuEntry<DrawnAction>[] {
  const sub = entries.filter((e) => BY_ITSELF.has(e.id));
  if (sub.length < 2) return [...entries];
  return entries.flatMap((e): MenuEntry<DrawnAction>[] =>
    e === sub[0]
      ? [{ id: 'byItself', label: ROW_MENU.byItselfMenu, group: e.group, sub }]
      : BY_ITSELF.has(e.id)
        ? []
        : [e],
  );
}

/**
 * The menu as it is drawn: how the session goes on by itself under On its own, and the rare entries
 * under More, the last before the destructive ones, each with its key and name. A single one stays
 * where it is. The palette lists them on their own.
 */
export function withMore(all: readonly MenuEntry<BarAction>[]): MenuEntry<DrawnAction>[] {
  const entries = withByItself(all);
  const rare = all.filter((e) => RARELY.has(e.id));
  if (rare.length < 2) return entries;
  const more: MenuEntry<DrawnAction> = {
    id: 'more',
    label: ROW_MENU.moreMenu,
    group: 'organise',
    sub: rare,
  };
  const rest: MenuEntry<DrawnAction>[] = entries.filter((e) => !RARELY.has(e.id));
  const last = rest.findIndex((e) => e.group === 'danger' || e.group === 'erase');
  rest.splice(last < 0 ? rest.length : last, 0, more);
  return rest;
}

export type ChoiceAction =
  | 'wakeAll'
  | 'stopAll'
  | 'keepAwakeAll'
  | 'doneAll'
  | 'bringBackAll'
  | GroupAction
  | Exclude<TeamAction, 'makeLead'>
  | 'leaveOut'
  | 'clear'
  | 'removeForGoodAll';

/**
 * The menu for several rows chosen at once, opened on one of them: what applies to each, said
 * with how many it reaches.
 */
export function choiceMenu(
  sessions: readonly HostedSession[],
  ctx: { daemon: boolean; groups?: GroupChoices; teams?: TeamChoices; away?: boolean },
): MenuEntry<ChoiceAction>[] {
  const ends = endsOf(sessions);
  const { live } = ends;
  const archived = sessions.length - live.length;
  const running = ends.running.length;
  const asleep = live.length - running;
  const noDaemon = ctx.daemon ? null : ROW_MENU.noDaemon;
  const entries: (MenuEntry<ChoiceAction> | null)[] = [
    asleep > 0
      ? { id: 'wakeAll', label: ROW_MENU.wakeMany(asleep), group: 'state', disabled: noDaemon }
      : null,
    running > 0
      ? { id: 'stopAll', label: ROW_MENU.stopMany(running), group: 'state', disabled: noDaemon }
      : null,
    live.length > 0
      ? {
          id: 'keepAwakeAll',
          label: ROW_MENU.keepAwakeMany(live.length),
          group: 'state',
          checked: live.every((s) => s.keepAwake === true),
        }
      : null,
    live.length > 0
      ? {
          id: 'doneAll',
          label: LIFECYCLE.doneMany(live.length),
          name: LIFECYCLE.done,
          group: 'organise',
          shortcut: 'terminals.done',
          note: LIFECYCLE.doneNoteMany,
        }
      : null,
    archived > 0
      ? { id: 'bringBackAll', label: ROW_MENU.bringBackMany(archived), group: 'organise' }
      : null,
    ...groupEntries(ctx.groups),
    // A lead is one session: Make lead is a single row's.
    ...(teamEntries(ctx.teams && { ...ctx.teams, canLead: false }, live.length === 0) as MenuEntry<
      Exclude<TeamAction, 'makeLead'>
    >[]),
    {
      id: 'leaveOut',
      label: LIFECYCLE.unchooseRow,
      name: LIFECYCLE.chooseRowShort,
      group: 'organise',
      shortcut: 'terminals.choose',
    },
    { id: 'clear', label: LIFECYCLE.clearSelection, group: 'organise' },
    archived > 0 && !ctx.away
      ? {
          id: 'removeForGoodAll',
          label: REMOVE_FOR_GOOD.actionMany(archived),
          name: REMOVE_FOR_GOOD.action,
          group: 'danger',
          note: REMOVE_FOR_GOOD.note,
        }
      : null,
  ];
  return entries.filter((e): e is MenuEntry<ChoiceAction> => e !== null);
}

export type HeadingAction =
  | 'fold'
  | 'newHere'
  | 'newGroup'
  | 'openProject'
  | 'openTickets'
  | 'changeIcon'
  | 'rename'
  | 'moveUp'
  | 'moveDown'
  | 'remove'
  | 'teamOfGroup'
  | 'openTeam'
  | 'newInTeam'
  | 'renameTeam'
  | 'endTeam'
  | TeamWorkAction;

/** What a heading's menu needs to know: a project's (or a folder's), one of its groups, or a team's. */
export type HeadingMenuTarget =
  | {
      kind: 'project';
      label: string;
      collapsed: boolean;
      /** It is a known project (it has a page); a folder no project holds has none. */
      project: boolean;
      /** Groups can be made: the list is grouped by project and the server keeps them. */
      groups: boolean;
    }
  | {
      kind: 'group';
      collapsed: boolean;
      first: boolean;
      last: boolean;
      /** Teams are on, and it holds sessions to make one of. */
      team?: boolean;
    }
  | {
      kind: 'team';
      collapsed: boolean;
      /** Whether it is paused, and by whom; undefined from a server that pauses and writes to none. */
      paused?: TeamPause | null;
    };

/**
 * A heading's menu (its right-click, the menu key, its "more" button). A project's: fold it, a new
 * session in it, a new group in it, its page, its tickets, and a known project's icon (a folder keeps none). A
 * group's: fold it, rename it, move it among its project's groups, a team of its sessions, and Remove
 * last (its sessions go back to the project). A team's: fold it, its page, writing to it, Pause or Go on,
 * a new session in it, its name, and End team last (its sessions stay; the toast has Undo).
 */
export function headingMenu(h: HeadingMenuTarget): MenuEntry<HeadingAction>[] {
  const fold: MenuEntry<HeadingAction> = {
    id: 'fold',
    label: h.collapsed ? GROUPS.unfold : GROUPS.fold,
    name: GROUPS.foldName,
    group: 'open',
    shortcut: 'terminals.toggleGroup',
  };
  if (h.kind === 'project') {
    const entries: (MenuEntry<HeadingAction> | null)[] = [
      fold,
      h.project ? { id: 'openProject', label: ROW_MENU.openProject, group: 'open' } : null,
      h.project ? { id: 'openTickets', label: ROW_MENU.openTickets, group: 'open' } : null,
      { id: 'newHere', label: TERMINAL.newIn(h.label), group: 'organise' },
      h.groups ? { id: 'newGroup', label: GROUPS.newGroup, group: 'organise' } : null,
      h.project ? { id: 'changeIcon', label: ROW_MENU.changeIcon, group: 'organise' } : null,
    ];
    return entries.filter((e): e is MenuEntry<HeadingAction> => e !== null);
  }
  if (h.kind === 'team') {
    return [
      fold,
      { id: 'openTeam', label: TEAM.open, group: 'open' },
      ...teamWork(h.paused),
      { id: 'newInTeam', label: TEAM.newIn, group: 'organise' },
      { id: 'renameTeam', label: TEAM.rename, group: 'organise' },
      { id: 'endTeam', label: TEAM.end, group: 'danger', note: TEAM.endNote },
    ];
  }
  const ofGroup: MenuEntry<HeadingAction>[] = h.team
    ? [{ id: 'teamOfGroup', label: TEAM.ofGroup, group: 'organise' }]
    : [];
  return [
    fold,
    { id: 'rename', label: GROUPS.rename, group: 'organise' },
    {
      id: 'moveUp',
      label: GROUPS.moveUp,
      group: 'organise',
      disabled: h.first ? GROUPS.first : null,
    },
    {
      id: 'moveDown',
      label: GROUPS.moveDown,
      group: 'organise',
      disabled: h.last ? GROUPS.last : null,
    },
    ...ofGroup,
    { id: 'remove', label: GROUPS.remove, group: 'danger', note: GROUPS.removeNote },
  ];
}

export type PageAction =
  | OpenAction
  | 'rename'
  | 'copyResume'
  | 'copyLink'
  | 'openPr'
  | 'changeIcon'
  | 'remind'
  | 'makeRoutine'
  | 'carryOn'
  | LongAction
  | 'continueHere'
  | 'archive'
  | 'bringBack';

/**
 * The session page's menu (/s/$id, its "more" button), in the order it shows: Rename where the
 * page renames the title in place (its R), the resume command where no button beside the menu
 * copies it, its link, its pull request, in the desktop app its folder in the person's own programs,
 * Change icon…, the row's Remind me…, Carry on while a
 * carry-on is held after the Mac slept (its Scheduled block's button), Make long-living… or Make
 * normal, Continue in Vitrine for one
 * not in Vitrine (disabled, saying why, while it runs elsewhere), then Archive or Bring back.
 * features/session/session-actions.tsx runs them.
 */
export function pageMenu(
  s: Pick<Session, 'archived' | 'prUrl'>,
  offer: {
    rename: boolean;
    resume: boolean;
    carryOn?: boolean;
    /** Whether it is long-living; absent: the server does not say. */
    long?: boolean;
    /** How it goes on by itself, when it is long-living and the server says. */
    longState?: LongWord | null;
    /** What can be done with it (session-can.ts), and what continuing it here costs. */
    can?: SessionCan | null;
    cost?: string | null;
    /** This page is a paired device's: what is of use on the Mac only is named so. */
    away?: boolean;
    /** In the desktop app: the programs its folder can be opened in. */
    openWith?: OpenWith | null;
  },
): MenuEntry<PageAction>[] {
  const entries: (MenuEntry<PageAction> | null)[] = [
    offer.rename
      ? { id: 'rename', label: TERMINAL.rename, group: 'organise', shortcut: 'session.rename' }
      : null,
    offer.resume
      ? {
          id: 'copyResume',
          label: (offer.away ? ROW_MENU.onMac : ROW_MENU).copyResume,
          group: 'copy',
        }
      : null,
    { id: 'copyLink', label: ROW_MENU.copyLink, group: 'copy' },
    isHttpUrl(s.prUrl) ? { id: 'openPr', label: ROW_MENU.openPr, group: 'open' } : null,
    ...openEntries(offer.openWith),
    { id: 'changeIcon', label: ROW_MENU.changeIcon, group: 'organise' },
    REMIND_ENTRY,
    ROUTINE_ENTRY,
    offer.carryOn
      ? { id: 'carryOn', label: AFTER_SLEEP.carryOn, group: 'state', note: AFTER_SLEEP.carryOnNote }
      : null,
    s.archived || offer.long === undefined ? null : longEntry(offer.long, offer.away === true),
    s.archived || !offer.long ? null : longPauseEntry(offer.longState),
    continueEntry(offer.can, offer.cost),
    // No Remove for good here: an archived session's page offers Bring back (its archived line
    // and this menu); the Sessions page's Archived view and the board's offer Remove for good.
    s.archived
      ? { id: 'bringBack', label: LIFECYCLE.bringBack, group: 'other' }
      : { id: 'archive', label: LIFECYCLE.archive, group: 'other' },
  ];
  return entries.filter((e): e is MenuEntry<PageAction> => e !== null);
}
