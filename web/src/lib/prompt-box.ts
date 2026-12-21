// What the one prompt box offers on each page (docs/chat.md, "Writing"; docs/master.md): a
// session's chat and the Master page draw the same box, with what differs turned on or off here.
// Plain data.

export interface BoxConfig {
  /** What @ picks: a file of the session's folder (put in the text) or a session (a chip). */
  at: 'files' | 'sessions';
  /** A / at the start opens the menu of commands and skills. */
  slash: boolean;
  /** Files can be attached: picked, pasted or dropped. */
  attach: boolean;
  /** Where what is written stays until sent (lib/chat-draft.ts); null keeps nothing. */
  draft: string | null;
  /** The up arrow steps through earlier prompts. */
  history: boolean;
  /** The terminal's own input is read while the box has the focus, to say it holds unsent text. */
  terminal: boolean;
  /**
   * Which send asks first when it would read a large context again (src/shared/cold-send.ts):
   * the box's own send (it types into the session), the extra action (Send as mine), or none.
   */
  cold: 'send' | 'extra' | null;
  /**
   * Prepared prompts (lib/prepared-prompts.ts): Set aside beside Send, and the list at the box,
   * kept with the draft. Off on the Master page for now.
   */
  prepare: boolean;
  /** Saved prompts: the picker beside the box and Save in the menus. Off on the Master page. */
  saved: boolean;
}

/** The key of the Master page's draft: its one conversation, kept as a session's is. */
export const MASTER_DRAFT = 'master';

export function sessionBox(hostedId: string | null): BoxConfig {
  return {
    at: 'files',
    slash: true,
    attach: true,
    draft: hostedId,
    history: true,
    terminal: true,
    cold: 'send',
    prepare: true,
    saved: true,
  };
}

export function masterBox(): BoxConfig {
  return {
    at: 'sessions',
    slash: false,
    attach: false,
    draft: MASTER_DRAFT,
    history: false,
    terminal: false,
    cold: 'extra',
    prepare: false,
    saved: false,
  };
}

// ----------------------------------------------------- @ picking a session
// (the Master page: the pick shows as a chip, lib/master.ts sends with it)

/** An @ being typed right before the caret: where it starts and the words after it. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!match) return null;
  const start = before.length - (match[2]?.length ?? 0) - 1;
  return { start, query: match[2] ?? '' };
}

/** The text once a picked session's @ is taken out of it (the pick shows as a chip instead). */
export function withoutMention(
  text: string,
  mention: { start: number; query: string },
): { text: string; caret: number } {
  const end = mention.start + 1 + mention.query.length;
  const next = `${text.slice(0, mention.start)}${text.slice(end)}`.replace(/ {2,}/g, ' ');
  return { text: next, caret: mention.start };
}

export interface Pickable {
  id: string;
  title: string;
  project: string | null;
  state: string;
  status: string | null;
}

/** Sessions for the @ list: those whose title or project holds every word, at most `max`. */
export function pickMatches<T extends Pickable>(
  sessions: readonly T[],
  query: string,
  picked: readonly string[],
  max = 8,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return sessions
    .filter((s) => !picked.includes(s.id))
    .filter((s) => {
      const text = `${s.title} ${s.project ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, max);
}
