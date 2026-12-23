// What the board offers for a card or a list row (docs/web.md, "Where an action lives"): a
// session's or a ticket's, in its state, as plain data. features/board/card-menu.tsx runs them.
import type { BoardEntry } from './board';
import { answerOnCard } from './board-answer';
import { ARCHIVED, PIN } from './glossary';
import { ROW_MENU } from './glossary-menus';
import { TERMINAL } from './glossary-terminal';
import type { MenuEntry } from './row-menu';
import { continueEntry, type SessionCan } from './session-can';

export type CardAction =
  | 'open'
  | 'openTab'
  | 'openInSessions'
  | 'project'
  | 'answer'
  | 'continueHere'
  | 'pin'
  | 'markRead'
  | 'archive'
  | 'copyId'
  | 'copyResume'
  | 'copyPath'
  | 'copyKey';

export interface CardMenuContext {
  /** The Sessions page's record of the session, when Vitrine runs it. */
  hostedId: string | null;
  /** What can be done with it (session-can.ts), once known, and what continuing it here costs. */
  can?: SessionCan | null;
  cost?: string | null;
  /** This page is a paired device's: what is of use on the Mac only is named so. */
  away?: boolean;
}

/** The card's menu: open and view, what it waits on, organise, copy. Nothing on it deletes. */
export function cardMenu(entry: BoardEntry, ctx: CardMenuContext): MenuEntry<CardAction>[] {
  const session = entry.kind === 'session' ? entry.session : null;
  const copyWords = ctx.away ? ROW_MENU.onMac : ROW_MENU;
  const entries: (MenuEntry<CardAction> | null)[] = [
    { id: 'open', label: ROW_MENU.open, group: 'open', shortcut: 'board.open' },
    { id: 'openTab', label: ROW_MENU.openTab, group: 'open' },
    ctx.hostedId ? { id: 'openInSessions', label: TERMINAL.openInSessions, group: 'open' } : null,
    session?.projectId ? { id: 'project', label: ROW_MENU.openProject, group: 'open' } : null,
    // Answered in the box over the card when the board can; else on its page.
    answerOnCard(entry) !== null
      ? { id: 'answer', label: ROW_MENU.answer, group: 'answer' }
      : entry.status === 'waiting'
        ? { id: 'answer', label: ROW_MENU.answer, group: 'answer', note: ROW_MENU.answerOnPage }
        : null,
    continueEntry(ctx.can, ctx.cost),
    {
      id: 'pin',
      label: entry.pinned ? PIN.unpin : PIN.pin,
      name: PIN.pin,
      group: 'organise',
      shortcut: 'board.pin',
    },
    entry.unread ? { id: 'markRead', label: ROW_MENU.markRead, group: 'organise' } : null,
    {
      id: 'archive',
      label: entry.archived ? ARCHIVED.bringBack : ARCHIVED.archive,
      name: ARCHIVED.archive,
      group: 'organise',
      shortcut: 'board.hide',
    },
    session ? { id: 'copyId', label: ROW_MENU.copyId, group: 'copy' } : null,
    session ? { id: 'copyResume', label: copyWords.copyResume, group: 'copy' } : null,
    session?.cwd ? { id: 'copyPath', label: copyWords.copyPath, group: 'copy' } : null,
    entry.kind === 'ticket' ? { id: 'copyKey', label: ROW_MENU.copyKey, group: 'copy' } : null,
  ];
  return entries.filter((e): e is MenuEntry<CardAction> => e !== null);
}
