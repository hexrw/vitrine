// Pages of a long list: how many there are, which one exists, and the rows on screen in words.

const count = (n: number) => n.toLocaleString('en-US');

/** How many pages `total` rows fill; one when there are none. */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

/** The page asked for when it exists, else the nearest one that does (0-based). */
export function clampPage(page: number, total: number, size: number): number {
  return Math.min(Math.max(0, page), pageCount(total, size) - 1);
}

/** "1–50 of 1,284": the rows on screen and how many there are. */
export function pageRange(offset: number, shown: number, total: number): string {
  if (total === 0) return 'No rows';
  const first = Math.min(offset + 1, total);
  return `${count(first)}–${count(Math.min(Math.max(offset + shown, first), total))} of ${count(total)}`;
}
