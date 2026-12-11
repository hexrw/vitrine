// Keyboard shortcuts: naming a key press, when shortcuts may fire, and sequences such as "g b".
// Structural types only, so this runs (and is tested) outside a browser.

export interface KeyPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

/** What a shortcut needs to know about the focused element. */
export interface FocusTarget {
  tagName: string;
  isContentEditable?: boolean;
  /** An input's type. */
  type?: string | null;
}

/** Input types that take typed text; checkboxes, radios, ranges and buttons do not. */
const TEXT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

/** Whether the focused element takes typed text, so a letter belongs to it. */
export function isTyping(target: FocusTarget | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return TEXT_TYPES.has((target.type ?? 'text').toLowerCase());
  return false;
}

/** The name a key is bound by: letters in lower case, characters as typed, the space bar as Space. */
export function keyName(press: Pick<KeyPress, 'key'>): string {
  if (press.key === ' ') return 'Space';
  return press.key.length === 1 ? press.key.toLowerCase() : press.key;
}

/**
 * App shortcuts never fire while typing, with a dialog open, or with Cmd, Ctrl
 * or Alt held (those belong to the browser and the system). Shift is allowed:
 * it only types a character such as ? or >.
 */
export function allowShortcut(
  press: KeyPress,
  target: FocusTarget | null,
  dialogOpen: boolean,
): boolean {
  if (press.metaKey || press.ctrlKey || press.altKey || press.isComposing) return false;
  return !dialogOpen && !isTyping(target);
}

/** A sequence being typed: the keys so far and when the last came. */
export interface Sequence {
  keys: readonly string[];
  at: number;
}

export const EMPTY_SEQUENCE: Sequence = { keys: [], at: 0 };

/** How long the second key of a sequence may wait. */
export const SEQUENCE_MS = 1200;

/**
 * Feeds one key into the sequence being typed. Bindings are keys separated by
 * spaces ("j", "g b"). A key that does not continue the sequence starts over on
 * its own, so "g" then "j" is still "j".
 */
export function feedKey(
  sequence: Sequence,
  key: string,
  now: number,
  bindings: readonly string[],
): { state: Sequence; match: string | null; pending: boolean } {
  const fresh = sequence.keys.length > 0 && now - sequence.at <= SEQUENCE_MS;
  const attempt = (keys: readonly string[]) => {
    const typed = keys.join(' ');
    if (bindings.includes(typed)) return { state: EMPTY_SEQUENCE, match: typed, pending: false };
    if (bindings.some((b) => b.startsWith(`${typed} `))) {
      return { state: { keys, at: now }, match: null, pending: true };
    }
    return null;
  };
  return (
    (fresh ? attempt([...sequence.keys, key]) : null) ??
    attempt([key]) ?? { state: EMPTY_SEQUENCE, match: null, pending: false }
  );
}

const ROVING_STEPS: Record<string, -1 | 1 | 'first' | 'last'> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  Home: 'first',
  PageUp: 'first',
  End: 'last',
  PageDown: 'last',
};

/**
 * The item a key moves the focus to in a row of `count` toggles from item `at`, looping as Radix's
 * roving focus does; null for any other key, a key with a modifier, or nowhere to go.
 */
export function rovingStep(press: KeyPress, at: number, count: number): number | null {
  const step = ROVING_STEPS[press.key];
  if (step === undefined || press.metaKey || press.ctrlKey || press.altKey || press.shiftKey) {
    return null;
  }
  if (count < 2 || at < 0 || at >= count) return null;
  if (step === 'first') return 0;
  if (step === 'last') return count - 1;
  return (at + step + count) % count;
}
