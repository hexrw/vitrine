// The keys that open a row's menu, as every desktop has them: the menu key, and Shift+F10; and the
// long press that does on a touch screen.

/** How long a finger rests before the menu opens, and how far (px) it may wander meanwhile. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

/** Whether a key opens a row's menu. */
export const opensMenu = (key: { key: string; shiftKey: boolean }): boolean =>
  key.key === 'ContextMenu' || (key.shiftKey && key.key === 'F10');
