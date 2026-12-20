// The New session dialog's First prompt field with a ticket picked (src/shared/ticket-start.ts has
// the rule). With the setting ticketStartsWork on, the field holds, as its real and editable value,
// the prompt the session will start with; the server makes the one sent from the same settings and
// the same ticket, so the page sends no text for it. Another ticket replaces it while the person
// has not changed it; clearing the ticket removes it. What the person typed, took from the recent
// prompts or cleared by hand is theirs: a typed prompt is sent as typed, a field cleared by hand
// sends none and the session waits.
import { firstPrompt, type TicketFacts, type TicketStartSettings } from '@shared/ticket-start';
import type { HostedSessionCreate } from '@shared/types';

/** The field: its text, and whether the person changed it (typed, took a recent one, cleared it). */
export interface PromptField {
  text: string;
  edited: boolean;
}

/** As the dialog opens: a prompt it was given (the helper's proposal) counts as the person's. */
export const promptOpened = (seed: string | null | undefined): PromptField => ({
  text: seed ?? '',
  edited: !!seed?.trim(),
});

/** What the person typed, or the recent prompt they took. */
export const promptTyped = (text: string): PromptField => ({ text, edited: true });

/**
 * The prompt a session made for this ticket starts with, as the server will make it; null for
 * none: no ticket, the switch off, or the settings not read yet.
 */
export const ticketPrompt = (
  ticket: TicketFacts | null,
  settings: TicketStartSettings | null | undefined,
): string | null => (ticket && settings ? firstPrompt({ ticket, settings }) : null);

/**
 * The field once the ticket's prompt is `made` (a ticket picked, another, none, its title read):
 * an unchanged field holds it (or nothing), a changed one stays as the person left it.
 */
export function promptFollows(field: PromptField, made: string | null): PromptField {
  if (field.edited || field.text === (made ?? '')) return field;
  return { text: made ?? '', edited: false };
}

/** A ticket chosen: a field the person emptied takes the new ticket's prompt again. */
export const promptOnPick = (field: PromptField): PromptField =>
  field.edited && !field.text.trim() ? { text: '', edited: false } : field;

/** Whether the field holds the ticket's prompt unchanged: the line under it says what it does. */
export const promptIsTickets = (field: PromptField, made: string | null): boolean =>
  !field.edited && made !== null && field.text === made;

/** Text that counts as typed for a new session (Enter starts another instead of opening one). */
export const promptOwn = (field: PromptField): string => (field.edited ? field.text : '');

/**
 * What the create request carries for the field and the ticket: a prompt the person wrote, as
 * typed (trimmed); else the ticket, for the server to make its prompt, with startWork false when
 * the person cleared the field by hand. The ticket's title and link go as the page knows them, null
 * included, so the server makes the prompt the field showed.
 */
export function promptRequest(
  field: PromptField,
  ticket: TicketFacts | null,
): Pick<HostedSessionCreate, 'prompt' | 'ticket' | 'startWork'> {
  const sent = ticket
    ? { ticket: { key: ticket.key, title: ticket.title ?? null, url: ticket.url ?? null } }
    : {};
  const text = field.text.trim();
  if (field.edited && text) return { prompt: text, ...sent };
  if (field.edited && ticket) return { prompt: null, ...sent, startWork: false };
  return { prompt: null, ...sent };
}
