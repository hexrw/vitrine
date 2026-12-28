// The key that presses the main button of a card in the chat (Allow once, Send answers, Approve):
// ⌘Enter, Ctrl+Enter off a Mac (docs/chat.md). Never from a text field but the chat's own message
// box with nothing in it, and not in the first half second of a card, so a key meant for something
// else allows nothing. The needs-you panel holds a click to the same half second: one on a button that
// has just come, or moved, under the pointer was meant for what stood there before. Plain data.
import type { KeyPress } from './keys';

/** How long a card stands before the key answers it. */
export const CARD_KEY_AFTER_MS = 500;

/**
 * Where the focus is: the message box of the chat the card waits in, another field that takes text,
 * or neither.
 */
export type CardFocus = 'message' | 'field' | 'page';

export function pressesCard(
  press: KeyPress & { repeat?: boolean },
  at: {
    focus: CardFocus;
    /** The message box holds something: text other than white space, a file, words being spoken. */
    written: boolean;
    /** A dialog, a menu or the palette is open over the card. */
    covered: boolean;
    /** Since when the card stands with a main button to press; null while none waits. */
    since: number | null;
    now: number;
  },
): boolean {
  if (press.key !== 'Enter' || !(press.metaKey || press.ctrlKey)) return false;
  if (press.altKey || press.shiftKey || press.repeat || press.isComposing) return false;
  if (at.focus === 'field' || (at.focus === 'message' && at.written)) return false;
  if (at.covered || at.since === null) return false;
  return at.now - at.since >= CARD_KEY_AFTER_MS;
}

/** Where a button stands in the window (px), and since when it stands there. */
export interface Spot {
  x: number;
  y: number;
  since: number;
}

/**
 * A button seen again: where it stands, since when. `scrolled`: the person moved it by scrolling, so
 * it is still the one they look at.
 */
export function spotOf(
  before: Spot | undefined,
  at: { x: number; y: number },
  now: number,
  scrolled = false,
): Spot {
  const stood = before && Math.abs(before.x - at.x) <= 1 && Math.abs(before.y - at.y) <= 1;
  if (stood) return before;
  return { x: at.x, y: at.y, since: before && scrolled ? before.since : now };
}

/** Whether a click on it counts: it stood there as long as a card stands before its key answers. */
export const takesClick = (spot: Spot, now: number): boolean =>
  now - spot.since >= CARD_KEY_AFTER_MS;
