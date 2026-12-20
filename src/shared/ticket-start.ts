// The first prompt of a new session made for a ticket: one rule for the New session dialog (which
// shows it), the create route (which makes the one sent) and `vitrine session new --ticket`.
//
// A prompt typed always wins, sent as typed. A resumed session, a session with no ticket, one asked
// to wait and the switch `ticketStartsWork` off get none from here. Otherwise the template
// `ticketStartPrompt` filled with the ticket's key, title and link; a value that is missing takes
// its clause with it. A ticket's title is other people's text: it goes in as one line, control
// characters and line breaks out, cut at TICKET_TITLE_MAX. Nothing else of a ticket (its body, its
// comments) is ever put in.

/** What the prompt may name of a ticket. */
export interface TicketFacts {
  /** As people write it: PRJ-123, #12. */
  key: string;
  title?: string | null;
  /** Its page; only an http(s) address is used. */
  url?: string | null;
}

/** The setting `ticketStartPrompt`'s default; `{key}`, `{title}` and `{url}` are filled in. */
export const TICKET_START_TEMPLATE =
  'Start work on {key}: {title}. Read the ticket first ({url}), check what it says against the code, then tell me your plan and begin.';

/** A ticket's title is cut at this many characters (an ellipsis ends it). */
export const TICKET_TITLE_MAX = 160;
const KEY_MAX = 64;
const URL_MAX = 600;

const NAMES = ['key', 'title', 'url'] as const;
type Name = (typeof NAMES)[number];

/**
 * Someone else's text as one line: format characters (bidi overrides, zero-width ones) out,
 * control characters and line breaks as spaces, spaces folded, then cut at `max` characters, at a
 * word when one ends near, with an ellipsis.
 */
export function oneLine(text: string, max: number): string {
  const line = text
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  const word = space >= (max * 2) / 3 ? cut.slice(0, space) : cut;
  return `${word.replace(/[\s.,;:!?-]+$/, '')}…`;
}

/** A value that may not start the prompt as an option or a slash command. */
const value = (text: string | null | undefined, max: number) =>
  oneLine(text ?? '', max).replace(/^[-/\s]+/, '');

/** An http(s) address with nothing that could break the line; '' for anything else. */
const link = (text: string | null | undefined): string => {
  const url = (text ?? '').trim();
  return url.length <= URL_MAX && /^https?:\/\/[^\s\p{C}()]+$/u.test(url) ? url : '';
};

/** The template without the clause of a value that is missing: " ({url})", ": {title}", "{x}". */
function dropClause(template: string, name: Name): string {
  const p = `\\{${name}\\}`;
  return template
    .replace(new RegExp(`\\s*\\(\\s*${p}\\s*\\)`, 'g'), '')
    .replace(new RegExp(`\\s*\\[\\s*${p}\\s*\\]`, 'g'), '')
    .replace(new RegExp(`\\s*(?:[:,;]|\\s[-–—])\\s*${p}`, 'g'), '')
    .replace(new RegExp(`[ \\t]*${p}`, 'g'), '');
}

/**
 * The prompt a session made for this ticket starts with: the template (the default when it is
 * empty) filled in one pass, so a title holding "{url}" stays as it is. Null without a key.
 */
export function ticketStartPrompt(
  ticket: TicketFacts,
  template: string | null | undefined = TICKET_START_TEMPLATE,
): string | null {
  const values: Record<Name, string> = {
    key: value(ticket.key, KEY_MAX),
    title: value(ticket.title, TICKET_TITLE_MAX),
    url: link(ticket.url),
  };
  if (!values.key) return null;
  let text = oneLine(template ?? '', 2000) || TICKET_START_TEMPLATE;
  for (const name of NAMES) if (!values[name]) text = dropClause(text, name);
  // "Why does it fail?" then the template's full stop: one mark, not "?.".
  if (/[.!?…]$/.test(values.title)) text = text.replace(/\{title\}\./g, '{title}');
  const made = text
    .replace(/\{(key|title|url)\}/g, (_, name: Name) => values[name])
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .replace(/^-+\s*/, '');
  return made || null;
}

/** The two settings the rule reads (AppSettings' own; absent: their defaults). */
export interface TicketStartSettings {
  ticketStartsWork?: boolean;
  ticketStartPrompt?: string;
}

/** What a new session's first prompt is made from. */
export interface FirstPromptInput {
  /** What was typed (the dialog's field, `--prompt`): sent as it is whenever it holds anything. */
  typed?: string | null;
  /** A Claude session resumed: not a new session, so nothing is made. */
  resume?: string | null;
  /** The ticket the session is made for. */
  ticket?: TicketFacts | null;
  /** False: this session opens and waits (the dialog's field cleared by hand, `--no-start`). */
  start?: boolean | null;
  settings: TicketStartSettings;
}

/** A new session's first prompt, or null for none (Claude then waits at an empty prompt). */
export function firstPrompt(input: FirstPromptInput): string | null {
  if (input.typed?.trim()) return input.typed;
  if (input.resume || !input.ticket || input.start === false) return null;
  if (input.settings.ticketStartsWork === false) return null;
  return ticketStartPrompt(input.ticket, input.settings.ticketStartPrompt);
}
