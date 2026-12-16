// What the Sessions page offers for a session, as plain data: its row's menu (right-click, the
// menu key, Shift+F10, a long press, the row's "more" button), the terminal bar's menu for the
// open one, and the palette's actions for it. The menu for several rows chosen at once too.
// Which entries show follows what makes sense for the session's kind; which are disabled follows
// what holds right now, with the reason. features/terminal/session-menu.tsx runs them.
import { compactBlock } from '@shared/compact-now';
import type { HostedSession, SessionDefaultView } from '@shared/types';
import { PANEL } from './glossary-activity';
import { BOX, CHAT } from './glossary-chat';
import { ROW_MENU } from './glossary-menus';
import { AUTO, COMPACT_NOW, COPY, LIFECYCLE, TERMINAL } from './glossary-terminal';
import { hostedLook } from './hosted';
import { isArchived } from './lifecycle';
import type { MenuEntry } from './row-menu';

export type SessionAction =
  | 'open'
  | 'focus'
  | 'showChat'
  | 'showTerminal'
  | 'find'
  | 'openTab'
  | 'activity'
  | 'full'
  | 'list'
  | 'sessionPage'
  | 'project'
  | 'answer'
  | 'sendAnswers'
  | 'wake'
  | 'stop'
  | 'interrupt'
  | 'continue'
  | 'compact'
  | 'keepAwake'
  | 'autoAccept'
  | 'rename'
  | 'newHere'
  | 'choose'
  | 'markRead'
  | 'done'
  | 'bringBack'
  | 'copyReply'
  | 'copyPieces'
  | 'copyId'
  | 'copyResume'
  | 'copyPath'
  | 'remove';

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
  /**
   * Whether its answers can be sent now: null while not known (the entry is offered), else why
   * not ("Vitrine does not run it"), or true.
   */
  sendNow?: true | string | null;
}

/** Brought over and never run here: no screen, no reply to copy, nothing to type into. */
export const screenless = (s: Pick<HostedSession, 'state' | 'startedAt'>): boolean =>
  s.state !== 'running' && s.startedAt === null;

/** The row's menu for one session, in its state. */
export function sessionMenu(s: HostedSession, ctx: SessionMenuContext): MenuEntry<SessionAction>[] {
  const running = s.state === 'running';
  const archived = isArchived(s);
  const noScreen = screenless(s);
  const look = hostedLook(s);
  const entries: (MenuEntry<SessionAction> | null)[] = [
    // open and view
    ctx.open && running
      ? { id: 'focus', label: ROW_MENU.typeHere, group: 'open', shortcut: 'terminals.focus' }
      : { id: 'open', label: ROW_MENU.open, group: 'open', keys: ['Enter'] },
    viewEntry(ctx.view ?? 'chat'),
    // The open session's conversation, the whole transcript read back from its end.
    ctx.open && s.claudeSessionId
      ? { id: 'find', label: CHAT.find.action, group: 'open', shortcut: 'terminals.find' }
      : null,
    { id: 'openTab', label: ROW_MENU.openTab, group: 'open' },
    noScreen
      ? null
      : {
          id: 'full',
          label: ctx.open && ctx.full ? TERMINAL.leaveFullWindow : TERMINAL.fullWindow,
          name: TERMINAL.fullWindow,
          group: 'open',
          shortcut: 'terminals.full',
        },
    ctx.list
      ? {
          id: 'list',
          label: ctx.list === 'hidden' ? TERMINAL.showList : TERMINAL.hideList,
          name: TERMINAL.listName,
          group: 'open',
          shortcut: 'terminals.list',
        }
      : null,
    {
      id: 'activity',
      label: PANEL.title,
      group: 'open',
      shortcut: 'terminals.activity',
      checked: ctx.open ? ctx.activityOpen === true : false,
    },
    s.claudeSessionId
      ? { id: 'sessionPage', label: TERMINAL.openSessionPage, group: 'open' }
      : null,
    s.project ? { id: 'project', label: ROW_MENU.openProject, group: 'open' } : null,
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
      : archived
        ? null
        : {
            id: 'wake',
            label: TERMINAL.wake,
            group: 'state',
            disabled: !ctx.daemon
              ? ROW_MENU.noDaemon
              : s.liveElsewhere
                ? TERMINAL.elsewhereRow
                : null,
          },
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
    archived || noScreen ? null : compactEntry(s),
    archived
      ? null
      : {
          id: 'keepAwake',
          label: LIFECYCLE.keepAwake,
          group: 'state',
          checked: s.keepAwake === true,
        },
    archived ? null : autoAcceptEntry(s),
    // organise
    { id: 'rename', label: TERMINAL.rename, group: 'organise' },
    { id: 'newHere', label: TERMINAL.newHere, group: 'organise' },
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
    // copy
    {
      id: 'copyReply',
      label: COPY.lastReply,
      group: 'copy',
      shortcut: 'terminals.copyReply',
      disabled: noScreen ? ROW_MENU.neverRan : null,
    },
    {
      id: 'copyPieces',
      label: COPY.pieces,
      group: 'copy',
      shortcut: 'terminals.copyPieces',
      disabled: noScreen ? ROW_MENU.neverRan : null,
    },
    { id: 'copyId', label: ROW_MENU.copyId, group: 'copy' },
    {
      id: 'copyResume',
      label: ROW_MENU.copyResume,
      group: 'copy',
      disabled: s.claudeSessionId ? null : ROW_MENU.noClaudeSession,
    },
    { id: 'copyPath', label: ROW_MENU.copyPath, group: 'copy' },
    // destructive, last
    { id: 'remove', label: TERMINAL.remove, group: 'danger', note: TERMINAL.removeNote },
  ];
  return entries.filter((e): e is MenuEntry<SessionAction> => e !== null);
}

/** The other view of the same session: Show the chat, or Show the terminal (the T key). */
function viewEntry(shown: SessionDefaultView): MenuEntry<SessionAction> {
  return shown === 'chat'
    ? {
        id: 'showTerminal',
        label: CHAT.showTerminal,
        name: CHAT.views,
        group: 'open',
        shortcut: 'terminals.view',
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
 * the setting covers every session without the switch.
 */
function autoAcceptEntry(s: HostedSession): MenuEntry<SessionAction> | null {
  const auto = s.autoAccept;
  if (!auto) return null;
  if (auto.kinds === 'nothing') {
    return { id: 'autoAccept', label: AUTO.switchLabel, group: 'state', note: AUTO.switchOff };
  }
  const all = auto.scope !== 'switched';
  return {
    id: 'autoAccept',
    label: AUTO.switchLabel,
    group: 'state',
    checked: all || auto.switch,
    disabled: all ? AUTO.switchAll : null,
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

/**
 * The terminal bar's menu for the open session: the row's entries, and what copying from its
 * terminal adds (the last reply as plain text, the selection as shown, how selections copy).
 */
export function barMenu(
  s: HostedSession,
  ctx: SessionMenuContext & { selection: boolean; asShown: boolean },
): MenuEntry<BarAction>[] {
  const entries: MenuEntry<BarAction>[] = sessionMenu(s, { ...ctx, open: true });
  if (screenless(s)) return entries;
  const at = entries.findIndex((e) => e.id === 'copyPieces');
  entries.splice(
    at + 1,
    0,
    { id: 'copyPlain', label: COPY.lastReplyAs('plain'), group: 'copy' },
    {
      id: 'copyShown',
      label: COPY.shownSelection,
      group: 'copy',
      shortcut: 'terminals.copyShown',
      disabled: ctx.selection ? null : ROW_MENU.noSelection,
    },
    { id: 'asShown', label: COPY.asShownDefault, group: 'copy', checked: ctx.asShown },
  );
  return entries;
}

export type ChoiceAction =
  | 'wakeAll'
  | 'stopAll'
  | 'keepAwakeAll'
  | 'doneAll'
  | 'bringBackAll'
  | 'leaveOut'
  | 'clear';

/**
 * The menu for several rows chosen at once, opened on one of them: what applies to each, said
 * with how many it reaches.
 */
export function choiceMenu(
  sessions: readonly HostedSession[],
  ctx: { daemon: boolean },
): MenuEntry<ChoiceAction>[] {
  const live = sessions.filter((s) => !isArchived(s));
  const archived = sessions.length - live.length;
  const asleep = live.filter((s) => s.state !== 'running').length;
  const running = live.length - asleep;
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
    {
      id: 'leaveOut',
      label: LIFECYCLE.unchooseRow,
      name: LIFECYCLE.chooseRowShort,
      group: 'organise',
      shortcut: 'terminals.choose',
    },
    { id: 'clear', label: LIFECYCLE.clearSelection, group: 'organise' },
  ];
  return entries.filter((e): e is MenuEntry<ChoiceAction> => e !== null);
}
