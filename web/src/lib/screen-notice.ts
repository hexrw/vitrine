// What the chat says while the session's terminal shows a screen of Claude Code's own that the
// chat cannot draw (docs/chat.md, "Claude Code's own screens"): a slash command's panel (/config,
// /model, /login...), a permission or question dialog no card holds, a "press Enter" screen. Told
// by Claude's live status (waiting, "dialog open") and by the screen read from the terminal
// (src/core/screen-dialog.ts), never by a command's name alone; the name a command sent from the
// box lends it is only its name. Plain data, no DOM.
import type { ScreenDialog } from '@shared/types';

/** A command sent from this box this recently opened what shows now. */
export const FROM_HERE_MS = 15_000;
/** A wait other than a dialog Claude Code opened (a permission prompt) may get its card this soon. */
export const CARD_GRACE_MS = 1500;

export interface ScreenNoticeInput {
  /** Claude's status (running sessions only) and what it waits on, from its live file. */
  status: string | null;
  waitingFor: string | null;
  /** When the status began; null when not known. */
  statusAt: number | null;
  /** A card the chat draws answers what Claude waits on (a held request, one lost to a restart). */
  card: boolean;
  /** The screen read from the terminal: undefined while not read, null when it shows none. */
  dialog: ScreenDialog | null | undefined;
  /** The last slash command sent from this box, and when. */
  sent: { command: string; at: number } | null;
  now: number;
}

export interface ScreenNotice {
  /** What it is: its own title or first tab, else the command that opened it; null when unknown. */
  name: string | null;
  /** The command sent from this box that opened it, when it was. */
  command: string | null;
  /** Its key line, as Claude Code writes it. */
  keys: string | null;
  /** Esc leaves it without choosing anything. */
  escCloses: boolean;
  /** Claude Code's question dialog: the board can answer it from the screen. */
  question: boolean;
  /**
   * Opened by a command sent from this box, and Claude's status says so: the Sessions page shows
   * the terminal by itself, and the chat again once it closes.
   */
  fromHere: boolean;
}

/** The slash command a prompt is, without its arguments ("/model"); null for anything else. */
export function commandOf(text: string): string | null {
  return /^\s*(\/[\w:.-]+)/.exec(text)?.[1] ?? null;
}

/**
 * What the chat says about the terminal's screen, or null when there is nothing the chat cannot
 * show: Claude takes prompts (or works) in its input box, or a card answers what it waits on.
 */
export function screenNotice(input: ScreenNoticeInput): ScreenNotice | null {
  const { status, waitingFor, statusAt, card, dialog, sent, now } = input;
  if (card || status === null) return null;
  const waiting = status === 'waiting';
  const opened = waiting && waitingFor === 'dialog open';
  // A permission prompt or a question gets its card from the hook a moment after the status says
  // it waits: give it that moment before saying the terminal shows something the chat does not.
  const otherWait = waiting && !opened && (statusAt === null || now - statusAt >= CARD_GRACE_MS);
  if (!opened && !otherWait && !dialog) return null;
  // The screen says no screen while the status still says one: the status is a step behind.
  if (dialog === null && !waiting) return null;
  const fresh = sent !== null && now - sent.at < FROM_HERE_MS ? sent.command : null;
  return {
    name: dialog?.name ?? fresh,
    command: fresh,
    keys: dialog?.keys ?? null,
    // Claude Code's own dialogs leave with Esc (also before the screen is read). Not what waits on
    // a decision (a permission prompt, a sandbox request), where Esc answers no.
    escCloses: otherWait ? false : (dialog?.escCloses ?? opened),
    question: dialog?.kind === 'question',
    fromHere: opened && fresh !== null,
  };
}
