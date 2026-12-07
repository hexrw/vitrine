// Cutting a search snippet to a length, shared by the server (src/core/resume-search.ts), which
// makes it, and the web app, which cuts it shorter where the screen is narrow.

export interface Snippet {
  snippet: string;
  /** The words found, as [from, to) offsets in `snippet`. */
  highlights: [number, number][];
}

const ELLIPSIS = '…';

/**
 * A snippet cut to about `max` characters around the first word found, at spaces only, so no
 * word is ever cut: an ellipsis says where text was left out. Shorter text is as it was.
 */
export function fitSnippet(
  text: string,
  highlights: readonly [number, number][],
  max: number,
): Snippet {
  if (text.length <= max) return { snippet: text, highlights: [...highlights] };
  const [a, b] = highlights[0] ?? [0, 0];
  // A third of the room before the first word found, the rest after it.
  let from = Math.max(0, Math.min(a - Math.floor((max - (b - a)) / 3), text.length - max));
  if (from > 0 && text[from - 1] !== ' ') {
    const next = text.indexOf(' ', from);
    if (next >= 0 && next < a) from = next + 1;
    else from = text.lastIndexOf(' ', from) + 1;
  }
  let to = Math.min(text.length, from + max - (from > 0 ? 1 : 0) - 1);
  if (to < text.length && text[to] !== ' ') {
    const before = text.lastIndexOf(' ', to);
    if (before > Math.max(from, b - 1)) to = before;
    else {
      const after = text.indexOf(' ', b);
      to = after >= 0 ? after : text.length;
    }
  }
  while (to > from && text[to - 1] === ' ') to--;
  const lead = from > 0 && !text.startsWith(ELLIPSIS, from) ? ELLIPSIS : '';
  const tail = to < text.length ? ELLIPSIS : '';
  const shift = lead.length - from;
  return {
    snippet: `${lead}${text.slice(from, to)}${tail}`,
    highlights: highlights
      .filter(([x, y]) => x >= from && y <= to)
      .map(([x, y]) => [x + shift, y + shift] as [number, number]),
  };
}
