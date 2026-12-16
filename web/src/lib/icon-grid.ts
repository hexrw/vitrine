// The icon picker's grid by keys (features/icons/icon-picker.tsx): plain data, loaded with it.

/**
 * Where a key moves the choice in the picker's grid of `count` icons, `columns` wide: the arrows
 * by one or a row, Home and End to the ends. -1: up out of the first row (back to the search
 * field). null: a key the grid does not take.
 */
export function gridStep(
  index: number,
  key: string,
  count: number,
  columns: number,
): number | null {
  if (count === 0) return null;
  const last = count - 1;
  switch (key) {
    case 'ArrowRight':
      return Math.min(index + 1, last);
    case 'ArrowLeft':
      return Math.max(index - 1, 0);
    case 'ArrowDown':
      return index + columns > last ? index : index + columns;
    case 'ArrowUp':
      return index - columns < 0 ? -1 : index - columns;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}
