// The key that presses the main button of a card in the chat (Allow once, Send answers, Approve):
// ⌘Enter, Ctrl+Enter off a Mac (docs/chat.md). Never while the person types, and not in the first
// half second of a card, so a key meant for something else allows nothing. Plain data.
import type { KeyPress } from './keys';

/** How long a card stands before the key answers it. */
export const CARD_KEY_AFTER_MS = 500;

export function pressesCard(
  press: KeyPress & { repeat?: boolean },
  at: {
    /** A field that takes text has the focus. */
    typing: boolean;
    /** A dialog, a menu or the palette is open over the card. */
    covered: boolean;
    /** Since when the card stands with a main button to press; null while it has none. */
    since: number | null;
    now: number;
  },
): boolean {
  if (press.key !== 'Enter' || !(press.metaKey || press.ctrlKey)) return false;
  if (press.altKey || press.shiftKey || press.repeat || press.isComposing) return false;
  if (at.typing || at.covered || at.since === null) return false;
  return at.now - at.since >= CARD_KEY_AFTER_MS;
}
