import type { BoardEntry } from '@/lib/board';
import { type DisplayTitle, displayTitle } from '@/lib/names';

export function entryTitle(entry: BoardEntry): DisplayTitle {
  if (entry.kind === 'session') return displayTitle(entry.session);
  const same = entry.name.toUpperCase() === entry.ticket.toUpperCase();
  return same ? { ticket: null, name: entry.ticket } : { ticket: entry.ticket, name: entry.name };
}

export const sessionsLabel = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;
