// What the Inbox offers for a notification (docs/inbox.md, "The page"), as plain data: the same
// entries in its row's context menu, its row's "more" button and its detail's, each with its key.
import { OWNER_KINDS } from '@shared/inbox-kinds';
import type { InboxNotification } from '@shared/types';
import { INBOX } from './glossary-inbox';
import { ROW_MENU } from './glossary-menus';
import { TEAM } from './glossary-team';
import { ACTS, type ActName, actsOf, keyAct, teamOfNotice } from './inbox-acts';
import type { MenuEntry } from './row-menu';

export type InboxAction =
  | ActName
  | 'open'
  | 'go'
  | 'openTeam'
  | 'read'
  | 'dismiss'
  | 'restore'
  | 'copy'
  | 'quiet'
  | 'mute'
  | 'muteSession';

export interface InboxMenuContext {
  /** Its text shows. */
  open: boolean;
  /** Where what it is about is in the app; null when it is no longer there. */
  path: string | null;
  /** Its kind's name. */
  kind: string;
  /** Its kind arrives read already; absent where the server knows no quiet kinds. */
  quiet?: boolean;
  /** Its session's arrive read; absent where it has none, or the server cannot mute one. */
  sessionMuted?: boolean;
  /** This page is a paired device's. */
  away?: boolean;
}

/** What the page itself offers, from the menu in its bar. */
export type InboxPageAction = 'readAll' | 'dismissRead' | 'unreadSessions' | 'kinds' | 'about';

/** Whether a kind can be muted: not one only the owner clears (remote access's own notices). */
export const canMute = (kind: string): boolean => !OWNER_KINDS.includes(kind);

/** Whether a notification can be dismissed here: remote access's own notices only at the Mac. */
export const canDismiss = (kind: string, away: boolean): boolean =>
  !away || !OWNER_KINDS.includes(kind);

/** What opening the page it is about is called, on the detail's button and in the menu. */
export const openWords = (about: NonNullable<InboxNotification['about']>): string =>
  about.type === 'session' ? INBOX.openSession : INBOX.goTo(about.label);

export function inboxMenu(
  n: Pick<InboxNotification, 'readAt' | 'about' | 'kind' | 'acts' | 'dismissedAt'>,
  ctx: InboxMenuContext,
): MenuEntry<InboxAction>[] {
  const main = keyAct(n)?.act;
  const entries: (MenuEntry<InboxAction> | null)[] = [
    ...actsOf(n).map(({ act }): MenuEntry<InboxAction> => {
      const { label, note } = ACTS[act];
      return {
        id: act,
        // Accepting is done where the proposal stands in full.
        label: act === 'accept' ? `${label}…` : label,
        note: act === 'accept' ? INBOX.readFirst : note,
        group: 'answer',
        ...(act === main ? { name: INBOX.act, shortcut: 'inbox.act' } : {}),
      };
    }),
    {
      id: 'open',
      label: ctx.open ? INBOX.closeIt : INBOX.readHere,
      name: INBOX.readHere,
      group: 'open',
      shortcut: 'inbox.open',
    },
    teamOfNotice(n) ? { id: 'openTeam', label: TEAM.open, group: 'open' } : null,
    ctx.path && n.about
      ? {
          id: 'go',
          label: openWords(n.about),
          name: INBOX.goTo('').trim(),
          group: 'open',
          shortcut: 'inbox.go',
        }
      : null,
    n.dismissedAt
      ? {
          id: 'restore',
          label: INBOX.bringBack,
          name: INBOX.dismiss,
          group: 'organise',
          shortcut: 'inbox.dismiss',
        }
      : {
          id: 'read',
          label: n.readAt === null ? INBOX.markRead : INBOX.markUnread,
          name: INBOX.markRead,
          group: 'organise',
          shortcut: 'inbox.read',
        },
    !n.dismissedAt && canDismiss(n.kind, ctx.away === true)
      ? { id: 'dismiss', label: INBOX.dismiss, group: 'organise', shortcut: 'inbox.dismiss' }
      : null,
    { id: 'copy', label: ROW_MENU.copyText, group: 'copy' },
    canMute(n.kind) && ctx.quiet !== undefined
      ? {
          id: 'quiet',
          label: ctx.quiet ? INBOX.loud(ctx.kind) : INBOX.quiet(ctx.kind),
          name: INBOX.quietName,
          note: ctx.quiet ? INBOX.loudHint : INBOX.quietHint,
          group: 'other',
          shortcut: 'inbox.quiet',
        }
      : null,
    canMute(n.kind)
      ? {
          id: 'mute',
          label: INBOX.mute(ctx.kind),
          name: INBOX.muteName,
          note: INBOX.muteHint,
          group: 'other',
          shortcut: 'inbox.mute',
        }
      : null,
    ctx.sessionMuted !== undefined
      ? {
          id: 'muteSession',
          label: ctx.sessionMuted ? INBOX.unmuteSession : INBOX.muteSession,
          name: INBOX.muteSession,
          note: ctx.sessionMuted ? INBOX.unmuteSessionHint : INBOX.muteSessionHint,
          group: 'other',
          shortcut: 'inbox.muteSession',
        }
      : null,
  ];
  return entries.filter((e): e is MenuEntry<InboxAction> => e !== null);
}

/** The page's own menu: what acts on the whole list, and where its settings and its Guide are. */
export function inboxPageMenu(ctx: {
  /** Unread notices among those listed. */
  unread: number;
  /** Read ones, listed or not. */
  read: number;
  /** Sessions with something new since the person last looked, on Everything. */
  sessions: number;
}): MenuEntry<InboxPageAction>[] {
  const entries: (MenuEntry<InboxPageAction> | null)[] = [
    {
      id: 'readAll',
      label: INBOX.markAllRead,
      group: 'state',
      shortcut: 'inbox.readAll',
      disabled: ctx.unread === 0 ? INBOX.nothingUnread : null,
    },
    {
      id: 'dismissRead',
      label: INBOX.dismissAllRead,
      note: INBOX.dismissAllReadLong,
      group: 'state',
      shortcut: 'inbox.dismissRead',
      disabled: ctx.read === 0 ? INBOX.nothingRead : null,
    },
    ctx.sessions > 0
      ? {
          id: 'unreadSessions',
          label: INBOX.unreadSessionsLink,
          note: INBOX.unreadSessions(ctx.sessions),
          group: 'other',
        }
      : null,
    { id: 'kinds', label: INBOX.kindsLink, group: 'other' },
    { id: 'about', label: INBOX.aboutPage, group: 'other' },
  ];
  return entries.filter((e): e is MenuEntry<InboxPageAction> => e !== null);
}
