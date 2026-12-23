// What the Inbox offers for a notification (docs/inbox.md, "The page"), as plain data: the same
// entries in its row's context menu and its "more" button, each with its key.
import { OWNER_KINDS } from '@shared/inbox-kinds';
import type { InboxNotification } from '@shared/types';
import { INBOX } from './glossary-inbox';
import { ROW_MENU } from './glossary-menus';
import type { MenuEntry } from './row-menu';

export type InboxAction = 'open' | 'go' | 'read' | 'dismiss' | 'copy' | 'mute';

export interface InboxMenuContext {
  /** Its text shows. */
  open: boolean;
  /** Where what it is about is in the app; null when it is no longer there. */
  path: string | null;
  /** Its kind's name. */
  kind: string;
  /** This page is a paired device's. */
  away?: boolean;
}

/** Whether a kind can be muted: not one only the owner clears (remote access's own notices). */
export const canMute = (kind: string): boolean => !OWNER_KINDS.includes(kind);

/** Whether a notification can be dismissed here: remote access's own notices only at the Mac. */
export const canDismiss = (kind: string, away: boolean): boolean =>
  !away || !OWNER_KINDS.includes(kind);

export function inboxMenu(
  n: Pick<InboxNotification, 'readAt' | 'about' | 'kind'>,
  ctx: InboxMenuContext,
): MenuEntry<InboxAction>[] {
  const entries: (MenuEntry<InboxAction> | null)[] = [
    {
      id: 'open',
      label: ctx.open ? INBOX.closeIt : INBOX.readHere,
      name: INBOX.readHere,
      group: 'open',
      shortcut: 'inbox.open',
    },
    ctx.path && n.about
      ? {
          id: 'go',
          label: INBOX.goTo(n.about.label),
          name: INBOX.goTo('').trim(),
          group: 'open',
          shortcut: 'inbox.go',
        }
      : null,
    {
      id: 'read',
      label: n.readAt === null ? INBOX.markRead : INBOX.markUnread,
      name: INBOX.markRead,
      group: 'organise',
      shortcut: 'inbox.read',
    },
    canDismiss(n.kind, ctx.away === true)
      ? { id: 'dismiss', label: INBOX.dismiss, group: 'organise', shortcut: 'inbox.dismiss' }
      : null,
    { id: 'copy', label: ROW_MENU.copyText, group: 'copy' },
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
  ];
  return entries.filter((e): e is MenuEntry<InboxAction> => e !== null);
}
