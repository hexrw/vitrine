// How a session is named on screen.
import { sessionTitle } from '@shared/session-title';
import type { Session } from '@shared/types';

/** What names a session: the title given where Vitrine runs it wins over Claude Code's. */
type Named = Pick<Session, 'id' | 'name' | 'cwd' | 'ticket'> & { givenTitle?: string | null };

/**
 * Claude Code cuts the titles it makes up for sessions at this many characters, often
 * mid-word; titles given by hand can be longer and are whole.
 */
export const CLAUDE_TITLE_CUT = 73;

/**
 * A title cut at a tool's fixed length in the middle of a word ends with an ellipsis. One that
 * ends on a space or a mark at that length cannot be told from a whole one and is left as it is.
 */
export const markCut = (name: string, cut: number): string =>
  name.length === cut && /[\p{L}\p{N}]$/u.test(name) ? `${name}…` : name;

const marked = (name: string) => markCut(name, CLAUDE_TITLE_CUT);

/**
 * The session's name without its ticket in front (the ticket is shown on its own), by the one
 * rule every page names a session by (src/shared/session-title.ts): the title given to it where
 * Vitrine runs it, else Claude Code's (marked when cut), else its folder.
 */
export function sessionName(s: Named): string {
  const given = s.givenTitle?.trim();
  const own = s.name?.trim();
  const name = given || (own ? marked(own) : sessionTitle(s));
  const ticket = s.ticket?.trim();
  if (!ticket || !name.toUpperCase().startsWith(ticket.toUpperCase())) return name;
  const after = name.slice(ticket.length);
  if (/^[A-Za-z0-9]/.test(after)) return name; // PRJ-813 is not PRJ-81
  return after.replace(/^[\s:–—-]+/, '') || name;
}

export interface DisplayTitle {
  /** Null when there is no ticket, or when the name is the ticket itself. */
  ticket: string | null;
  name: string;
}

export function displayTitle(s: Named): DisplayTitle {
  const name = sessionName(s);
  const ticket = s.ticket?.trim() || null;
  return { ticket: ticket && ticket.toUpperCase() !== name.toUpperCase() ? ticket : null, name };
}

/** The title as plain text, for document titles and labels. */
export function titleText(s: Named): string {
  const { ticket, name } = displayTitle(s);
  return ticket ? `${ticket} ${name}` : name;
}

interface Times {
  updatedAt: number | null;
  startedAt: number | null;
  lastItemAt?: number;
}

/** When the session last did anything: an update, a new item, or its start. */
export function lastActive(s: Times): number {
  return Math.max(s.updatedAt ?? 0, s.lastItemAt ?? 0, s.startedAt ?? 0);
}

/** A word the shell reads as one argument. */
export function shellQuote(word: string): string {
  if (/^[\w@%+=:,./-]+$/.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The command that reopens the session in Claude Code. */
export function resumeCommand(s: Pick<Session, 'id' | 'cwd'>): string {
  const resume = `claude --resume ${s.id}`;
  return s.cwd ? `cd ${shellQuote(s.cwd)} && ${resume}` : resume;
}
