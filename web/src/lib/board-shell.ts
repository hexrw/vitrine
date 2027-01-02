// What the shell asks of the board's answer: how many sessions ask now (the browser's title) and the
// sessions of a ticket's address. Apart from board.ts, which groups and orders the cards, comes with
// the board and exports these too: a module the first load imports goes into it whole.
import type { SessionCard } from '@shared/types';
import { lastActive } from './names';

/** How many sessions ask something now, archived ones aside. */
export const askingNow = (sessions: readonly SessionCard[]): number =>
  sessions.filter((s) => !s.archived && s.status === 'waiting').length;

/** Every session of one ticket, hidden ones too, most recently active first. */
export function sessionsOfTicket(sessions: readonly SessionCard[], ticket: string): SessionCard[] {
  const wanted = ticket.trim().toUpperCase();
  return sessions
    .filter((s) => s.ticket?.trim().toUpperCase() === wanted)
    .sort((a, b) => lastActive(b) - lastActive(a));
}
