// What a ticket of the board offers (docs/tickets-board.md), as plain data: the same entries in its
// menu, on its button and by its keys. features/tickets/ runs them.
import type { BoardTicket } from '@shared/types';
import { isHttpUrl } from './files';
import { ROW_MENU } from './glossary-menus';
import { TICKET_BOARD } from './glossary-ticket-board';
import { TICKET_SOURCES } from './glossary-tickets';
import type { MenuEntry } from './row-menu';

export type TicketAction = 'open' | 'openSession' | 'tracker' | 'start' | 'copyKey';

/** What a ticket of a GitHub Project may be besides an issue, as the server says it in `kind`. */
export const PULL_REQUEST = 'Pull request';
export const DRAFT_ISSUE = 'Draft issue';

/** A note on a GitHub Project that is no issue yet: it has no number, so nothing can start from it. */
export const isDraft = (t: Pick<BoardTicket, 'kind'>): boolean => t.kind === DRAFT_ISSUE;

/** What a ticket is called in its menu and its buttons: its key, a draft by its title. */
export const ticketName = (t: Pick<BoardTicket, 'key' | 'kind' | 'title'>): string =>
  (isDraft(t) && t.title) || t.key;

/**
 * Where a ticket's title leads: its page in Vitrine once a session had it, else the ticket at its
 * tracker in a new tab; with no address, the page Vitrine makes of its key.
 */
export type TicketPlace =
  | { at: 'work'; id: string }
  | { at: 'tracker'; url: string }
  | { at: 'key'; key: string };

export const ticketPlace = (t: Pick<BoardTicket, 'workItemId' | 'url' | 'key'>): TicketPlace =>
  t.workItemId
    ? { at: 'work', id: t.workItemId }
    : isHttpUrl(t.url)
      ? { at: 'tracker', url: t.url }
      : { at: 'key', key: t.key };

/** The one button a card shows: its session when it has one, else a new one; a draft has none. */
export const mainAction = (
  t: Pick<BoardTicket, 'session' | 'kind'>,
): 'openSession' | 'start' | null => (t.session ? 'openSession' : isDraft(t) ? null : 'start');

export function ticketMenu(
  t: Pick<BoardTicket, 'workItemId' | 'url' | 'key' | 'source' | 'session' | 'kind'>,
): MenuEntry<TicketAction>[] {
  const outside = ticketPlace(t).at === 'tracker';
  const entries: (MenuEntry<TicketAction> | false)[] = [
    !outside && {
      id: 'open',
      label: ROW_MENU.openTicket,
      group: 'open',
      shortcut: 'tickets.open',
    },
    t.session !== null && { id: 'openSession', label: TICKET_BOARD.openSession, group: 'open' },
    isHttpUrl(t.url) && {
      id: 'tracker',
      label: TICKET_BOARD.openIn(TICKET_SOURCES[t.source]),
      group: 'open',
      // The title leads there, so Enter does.
      ...(outside ? { keys: ['Enter'] } : {}),
    },
    !isDraft(t) && {
      id: 'start',
      label: TICKET_BOARD.start,
      group: 'state',
      shortcut: 'tickets.start',
    },
    !isDraft(t) && { id: 'copyKey', label: ROW_MENU.copyKey, group: 'copy' },
  ];
  return entries.filter((e): e is MenuEntry<TicketAction> => e !== false);
}
