// The keys that open a row's menu, as every desktop has them: the menu key, and Shift+F10.

/** Whether a key opens a row's menu. */
export const opensMenu = (key: { key: string; shiftKey: boolean }): boolean =>
  key.key === 'ContextMenu' || (key.shiftKey && key.key === 'F10');
