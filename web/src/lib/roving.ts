// Keyboard reach inside a list or a menu bar that is one Tab stop (docs/web.md, "Where an action
// lives"): where the arrows, Home and End move from the item that has the focus. Plain data.

/** The index the key moves to among `count` items from `at` (-1: none has it), or null. */
export function listStep(count: number, at: number, key: string): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return at < 0 ? 0 : Math.min(count - 1, at + 1);
    case 'ArrowUp':
      return at < 0 ? 0 : Math.max(0, at - 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** Keys a list that is one Tab stop answers: these, Tab (out of it) and ← → inside a row. */
export const ROVING_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End'] as const;
