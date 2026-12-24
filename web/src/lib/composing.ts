// What a key pressed in a text box means while text is being put in some other way than key by key:
// an input method composing a word, or the system's dictation settling one. Every box where text
// goes to an agent asks here, so Enter never sends half a word and Esc never closes what is around
// the box while it only ends the composition. No DOM types: the web tests run without them.

/** A key press as the browser reports it (React's `event.nativeEvent`). */
export interface Press {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  isComposing?: boolean;
  /** 229: the key went to the input method. */
  keyCode?: number;
}

/**
 * The key belongs to a composition. Safari sends the Enter that confirms one after it has ended,
 * with `isComposing` false already and only the key code 229 left to tell it by.
 */
export const composing = (press: Press): boolean =>
  press.isComposing === true || press.keyCode === 229;

/** What Enter means in a box where it sends: send, a new line, or nothing of ours. */
export function enterMeans(press: Press): 'send' | 'newline' | null {
  if (press.key !== 'Enter' || composing(press)) return null;
  return press.shiftKey || press.altKey ? 'newline' : 'send';
}

/** ⌘Enter or Ctrl+Enter, in a box where Enter alone is a new line. */
export const modEnter = (press: Press): boolean =>
  press.key === 'Enter' && !composing(press) && (press.metaKey === true || press.ctrlKey === true);

/** Esc meant for the page, not for the composition it would end. */
export const escapes = (press: Press): boolean => press.key === 'Escape' && !composing(press);
