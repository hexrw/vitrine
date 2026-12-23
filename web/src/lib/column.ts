// The app's one column (components/app-sidebar.tsx): how wide it is, which page icons its top row
// shows and which of them with their word (what does not fit goes in its More menu; the main pages
// and Search always stay), and how its state reads for
// the open session's menu. Pure, so the web tests run it without a DOM.
import type { SidebarItem, Theme } from '@shared/types';

/** Where the owner's dragged width is kept: the key the Sessions list's width had. */
export const COLUMN_WIDTH_KEY = 'vitrine.sessions.listWidth';
/** The narrowest the list in the column drags to, in px. */
export const COLUMN_MIN = 280;
/**
 * What the column draws around its list, in px at the usual text size: the floating frame's
 * margin and border and the list's own margin. The column is the list's width and this.
 */
export const COLUMN_FRAME = 26;

/** The column's own width for a window: a quarter of it, 288 to 416 px, grown with the text size. */
export function columnDefault(windowWidth: number, scale = 1): number {
  return Math.round(scale * Math.min(416, Math.max(288, windowWidth / 4)));
}

/** A width kept between the minimum and half the window (the page keeps the rest). */
export function clampColumn(width: number, windowWidth: number): number {
  const max = Math.max(COLUMN_MIN, Math.floor(windowWidth / 2));
  return Math.round(Math.min(max, Math.max(COLUMN_MIN, width)));
}

/** The width to draw: what the owner dragged it to (stored), else the default; kept in bounds. */
export function columnWidth(stored: string | null, windowWidth: number, scale = 1): number {
  const n = Number(stored);
  const dragged = stored && Number.isFinite(n) && n >= COLUMN_MIN && n <= 4000;
  return clampColumn(dragged ? n : columnDefault(windowWidth, scale), windowWidth);
}

/** A top-row icon: a page of the sidebar's list, or Search. */
export type ColumnIcon = SidebarItem | 'search';

/** The top row's icons in their order: the owner's pages, then Search. */
export function columnIcons(main: readonly SidebarItem[]): ColumnIcon[] {
  return [...main, 'search'];
}

/** How many icons `size` px wide fit across `width` px with `gap` between them. */
export function iconsAcross(width: number, size: number, gap: number): number {
  if (width < size) return 0;
  return Math.floor((width + gap) / (size + gap));
}

/**
 * The top row: every icon when they fit across; otherwise the first ones and, in the last place,
 * More, which holds the rest (in their order).
 */
export function iconRow<T>(
  items: readonly T[],
  width: number,
  size: number,
  gap: number,
): { shown: T[]; more: T[] } {
  const fit = iconsAcross(width, size, gap);
  if (items.length <= fit) return { shown: [...items], more: [] };
  const keep = Math.max(0, fit - 1);
  return { shown: items.slice(0, keep), more: items.slice(keep) };
}

/**
 * The top row (`columnIcons`): as `iconRow`, except that Search never folds. When the row
 * overflows, Search keeps the place just before More and the pages before it fold instead, from
 * the end.
 */
export function topRow(
  icons: readonly ColumnIcon[],
  width: number,
  size: number,
  gap: number,
): { shown: ColumnIcon[]; more: ColumnIcon[] } {
  const pages = icons.filter((icon) => icon !== 'search');
  if (pages.length === icons.length) return iconRow(icons, width, size, gap);
  const row = iconRow(pages, width - (size + gap), size, gap);
  return { shown: [...row.shown, 'search'], more: row.more };
}

/**
 * The main pages: their word stands beside their icon while the column is wide enough. The words
 * go from the end of this list as it narrows; the row itself keeps the owner's order.
 */
export const WORDED: readonly ColumnIcon[] = ['sessions', 'todo', 'inbox', 'search'];

/**
 * The top row with words: the main pages (`WORDED`) always show, as many of them with their word
 * as fit, then the other pages' icons in what is left; More holds the rest. `words`: how much
 * wider an icon is with its word, in px; null before it is measured. Where not even one word fits
 * it is the row of icons alone (`topRow`).
 */
export function wordRow(
  icons: readonly ColumnIcon[],
  words: Partial<Record<ColumnIcon, number>> | null,
  width: number,
  size: number,
  gap: number,
): { shown: ColumnIcon[]; more: ColumnIcon[]; worded: ColumnIcon[] } {
  const main = WORDED.filter((page) => icons.includes(page));
  const rest = icons.filter((page) => !main.includes(page));
  for (let n = words ? main.length : 0; n > 0; n--) {
    const worded = main.slice(0, n);
    const taken =
      main.length * (size + gap) + worded.reduce((sum, page) => sum + (words?.[page] ?? 0), 0);
    const fit = iconsAcross(width - taken, size, gap);
    if (rest.length === 0 ? taken - gap > width : fit < 1) continue;
    const kept = rest.length <= fit ? rest : rest.slice(0, fit - 1);
    return {
      shown: icons.filter((page) => main.includes(page) || kept.includes(page)),
      more: rest.slice(kept.length),
      worded,
    };
  }
  return { ...topRow(icons, width, size, gap), worded: [] };
}

/**
 * The foot: its `fixed` buttons (Settings, the Master agent, the helper, the shortcuts, the theme)
 * always, then the system pages as they fit after them; More holds the rest.
 */
export function footRow<T>(
  pages: readonly T[],
  fixed: number,
  width: number,
  size: number,
  gap: number,
): { shown: T[]; more: T[] } {
  return iconRow(pages, width - fixed * (size + gap), size, gap);
}

/**
 * How the column stands for the open session's menu (Hide or Show the sidebar): none on a phone,
 * where the column is a drawer.
 */
export function listView(isMobile: boolean, open: boolean): 'shown' | 'hidden' | null {
  if (isMobile) return null;
  return open ? 'shown' : 'hidden';
}

const THEME_ORDER: readonly Theme[] = ['light', 'system', 'dark'];

/** The foot's theme button: light, the system's, dark, and round again. */
export function nextTheme(theme: Theme): Theme {
  return THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length] ?? 'system';
}
