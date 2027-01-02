// The app's column (components/app-sidebar.tsx): the rail, which shows on every page and never
// folds, and beside it the Sessions list, which ⌘B folds. How wide the list is, which pages the
// rail shows at a height (the rest go in its More menu), and how the list stands for the open
// session's menu. Pure, so the web tests run it without a DOM.
import type { SidebarItem, Theme } from '@shared/types';

/** Where the owner's dragged width is kept: the key the Sessions list's width had. */
export const COLUMN_WIDTH_KEY = 'vitrine.sessions.listWidth';
/** The rail's width in px at the usual text size: --rail-w (app.css). The column is it and the list. */
export const RAIL_WIDTH = 56;
/** The list's own width at the usual text size, and the bounds of a drag, in px. */
export const COLUMN_DEFAULT = 320;
export const COLUMN_MIN = 240;
export const COLUMN_MAX = 416;

/** A width kept between the bounds, and under half the window (the page keeps the rest). */
export function clampColumn(width: number, windowWidth: number): number {
  const max = Math.max(COLUMN_MIN, Math.min(COLUMN_MAX, Math.floor(windowWidth / 2)));
  return Math.round(Math.min(max, Math.max(COLUMN_MIN, width)));
}

/**
 * The width to draw: what the owner dragged it to (stored), else its own, grown with the text
 * size; kept in bounds, so a width kept from before them still counts.
 */
export function columnWidth(stored: string | null, windowWidth: number, scale = 1): number {
  const n = Number(stored);
  const dragged = stored && Number.isFinite(n) && n >= COLUMN_MIN && n <= 4000;
  return clampColumn(dragged ? n : COLUMN_DEFAULT * scale, windowWidth);
}

/** An icon of the rail's: a page of the sidebar's list, or Search, which opens the palette. */
export type ColumnIcon = SidebarItem | 'search';

/** The main ones, in their usual order: at the rail's top, each with its word under its icon. */
export const WORDED: readonly ColumnIcon[] = ['sessions', 'map', 'todo', 'inbox', 'search'];

/**
 * The rail's pages: the main ones, which give way last, and the others. Once the owner has set an
 * order (`ordered`) the main ones follow it too, Search last.
 */
export function railPages(
  main: readonly SidebarItem[],
  ordered = false,
): { main: ColumnIcon[]; others: SidebarItem[] } {
  const shown: readonly ColumnIcon[] = [...main, 'search'];
  return {
    main: (ordered ? shown : WORDED).filter((p) => WORDED.includes(p) && shown.includes(p)),
    others: main.filter((p) => !WORDED.includes(p)),
  };
}

/** The rail's measures in px: a main page's height, another's, and the gap between two. */
export interface RailSize {
  main: number;
  other: number;
  gap: number;
}

/**
 * What `height` px have room for: the main pages (`mains`: how many), the others, and under them
 * the switch between the modes (`mode`: this device has one), as tall as a main page. More takes
 * the rest. The others give way first, from the bottom up, then the switch: no other page shows
 * where it has no room. Last go the main pages, from the bottom up too. Not measured yet (null):
 * all of them.
 */
export function railFit<T>(
  others: readonly T[],
  mains: number,
  height: number | null,
  size: RailSize,
  mode = false,
): { mains: number; shown: T[]; more: T[]; mode: boolean } {
  if (height === null) return { mains, shown: [...others], more: [], mode };
  // What is left under so many places of a main page's height, with a gap for the next one.
  const under = (places: number) => height + size.gap - places * (size.main + size.gap);
  const fits = Math.min(mains, Math.max(0, Math.floor(under(0) / (size.main + size.gap))));
  if (mode && under(mains + 1) < 0) {
    return { mains: fits, shown: [], more: [...others], mode: false };
  }
  const left = under(mode ? mains + 1 : mains);
  const fit = Math.max(0, Math.floor(left / (size.other + size.gap)));
  return { mains: fits, shown: others.slice(0, fit), more: others.slice(fit), mode };
}

/**
 * Where the switch between the simple view and Advanced mode stands: on the rail; in More while the
 * rail is too short for it (`fits`: railFit's `mode`); and while the window is so narrow that the
 * rail is a drawer, also in the Sessions dropdown and in the bar of the Sessions page with none open.
 * A phone is always simple and has it nowhere.
 */
export function modePlaces(s: { phone: boolean; narrow: boolean; fits: boolean }): {
  rail: boolean;
  more: boolean;
  switcher: boolean;
  bar: boolean;
} {
  return {
    rail: !s.phone && s.fits,
    more: !s.phone && !s.fits,
    switcher: !s.phone && s.narrow,
    bar: !s.phone && s.narrow,
  };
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
