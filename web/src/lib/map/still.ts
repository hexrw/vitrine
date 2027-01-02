// The stills of all screens (docs/map.md, "All screens"): what is asked of the server for which tile,
// how large a tile's letters are, and, where a tile is too small to be read, the picture of lines it
// has instead, as one sees a page from across a room. Plain data.
import { stillLines } from '@shared/map-still';
import type { MapPreviewEvent, MapStill } from '@shared/types';

export type Shown = Extract<MapStill, { t: 'chat' | 'screen' }>;

/** As many as the server answers at once (src/server/map-stills.ts). */
export const MOST_ASKED = 100;
/** A still not looked at again for so long says how old it is. */
const AGED_MS = 60_000;

export interface Wanted {
  id: string;
  pane: 'chat' | 'terminal';
  /** What the page has of it. */
  v: string | null;
}

/** The address for them, the first MOST_ASKED; null for none. */
export function stillsPath(wanted: readonly Wanted[]): string | null {
  const asked = wanted.slice(0, MOST_ASKED);
  const part = (name: string, pane: Wanted['pane']) => {
    const ids = asked
      .filter((w) => w.pane === pane)
      .map(({ id, v }) => encodeURIComponent(id) + (v ? `~${v}` : ''));
    return ids.length > 0 ? [`${name}=${ids.join(',')}`] : [];
  };
  const query = [...part('chat', 'chat'), ...part('screen', 'terminal')];
  return query.length > 0 ? `/api/map/stills?${query.join('&')}` : null;
}

/** What is followed live, as a still has it: a tile looks the same whether it is live or not. */
export function stillOf(event: Extract<MapPreviewEvent, { t: 'chat' | 'screen' }>): Shown | null {
  if (event.t === 'screen') return { ...event, v: '' };
  const lines = stillLines(event.items, event.writing?.text ?? null);
  return lines.length > 0 ? { t: 'chat', id: event.id, v: '', lines } : null;
}

/** How old a still is once that is worth a word; null before. */
export const agedFrom = (at: number, now: number): number | null =>
  now - at > AGED_MS ? at : null;

/**
 * A tile's letters, in px: small ones, so that it holds about as much as a window does, and larger as
 * the tile is. A terminal's rows have their width; a chat's words go on in the next line, so they can
 * be larger and read.
 */
export const lettersFor = (wide: number, as: Shown['t']): number =>
  Math.round(Math.max(6, Math.min(12, wide / (as === 'chat' ? 29 : 40))) * 4) / 4;

/** One line of the picture: how far in it begins and ends, from 0 to 1, and who wrote it. */
export interface Bar {
  row: number;
  from: number;
  to: number;
  by: 'you' | 'claude' | 'did';
}

/** So many letters of a chat go across a small tile. */
const CHAT_COLS = 64;
/** A terminal wider than this is cut: its end is empty nearly always. */
const SCREEN_COLS = 110;

const made = new WeakMap<Shown, { rows: number; bars: Bar[] }>();

/** A still as bars, its last rows, counted from the top; `rows` is how many there is room for. */
export function barsOf(still: Shown, rows: number): Bar[] {
  const known = made.get(still);
  if (known?.rows === rows) return known.bars;
  const bars = rows > 0 ? (still.t === 'chat' ? chatBars(still) : screenBars(still)) : [];
  const last = bars.at(-1)?.row ?? -1;
  // What goes on above is cut; what fits begins at the top, as it does on a page.
  const up = Math.max(0, last + 1 - rows);
  const kept = bars.filter((b) => b.row >= up).map((b) => ({ ...b, row: b.row - up }));
  made.set(still, { rows, bars: kept });
  return kept;
}

function chatBars({ lines }: Extract<Shown, { t: 'chat' }>): Bar[] {
  const bars: Bar[] = [];
  let row = 0;
  lines.forEach((line, i) => {
    if (i > 0 && lines[i - 1]?.by !== line.by) row++;
    for (let left = line.text.length; left > 0; left -= CHAT_COLS) {
      bars.push({ row: row++, from: 0, to: Math.min(1, left / CHAT_COLS), by: line.by });
    }
  });
  return bars;
}

function screenBars({ text, cols }: Extract<Shown, { t: 'screen' }>): Bar[] {
  const wide = Math.min(SCREEN_COLS, Math.max(40, cols));
  return text.split('\n').flatMap((line, row): Bar[] => {
    const words = line.trim();
    if (!words) return [];
    const from = line.length - line.trimStart().length;
    if (from >= wide) return [];
    const by = /^[>❯]/.test(words) ? 'you' : /^[⎿│]/.test(words) ? 'did' : 'claude';
    return [{ row, from: from / wide, to: Math.min(1, line.trimEnd().length / wide), by }];
  });
}
