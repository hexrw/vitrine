// The phone layout (docs/web.md, "On a phone"): what counts as a phone for the layout, the bottom
// bar's entries and its More sheet, when the bar hides, and the shell's parts on a phone and at a
// desk. Pure, so the rules are tested without a browser; hooks/use-phone.ts reads the browser.
//
// Which mode a device gets is lib/device.ts's question (a phone is always simple, decided by the
// device, and so is a paired device that is no computer). What a paired device may do is `isPairedDevice`'s
// (features/remote/caller.ts). This is the layout's alone: one hand on a small touch screen.

import { SIDEBAR_ITEMS } from '@shared/sidebar-items';
import type { SidebarItem } from '@shared/types';
import { columnShows, type ModeContext } from './modes-shell';

/** The window's width, in px, below which a touch screen gets the phone layout (Tailwind's sm). */
export const PHONE_WIDTH = 640;

/**
 * A screen whose shorter side is under this (px) is a phone's: the widest phones have about 480,
 * the smallest tablets 600. The screen's, not the window's: a keyboard never changes it.
 */
export const PHONE_SHORT = 500;

export interface PhoneSignals {
  /** The primary pointer is coarse, a finger: `(pointer: coarse)`. */
  coarse: boolean;
  /** The window's width in px. */
  width: number;
  /** The screen's shorter side in px, the same whichever way it is held. */
  short: number;
}

/**
 * Whether the page takes the phone layout: a touch screen narrower than 640 px or of a phone's
 * size, so a phone turned on its side stays one (isPhoneLandscape). A narrow desktop window (a fine
 * pointer) keeps the desk's layout, and so does a tablet, which has the room for it. Paired or not
 * makes no difference: a laptop paired through remote access has a desk's screen and pointer.
 */
export function isPhoneLayout(s: PhoneSignals): boolean {
  return s.coarse && (s.width < PHONE_WIDTH || s.short < PHONE_SHORT);
}

/** The least width (px) of a phone on its side: more than any has upright, so a keyboard that
 * shortens the window never makes it one. */
export const LANDSCAPE_WIDTH = 560;

/** Whether the phone layout is on its side: wide enough, and no taller than a phone is wide. */
export function isPhoneLandscape(s: { phone: boolean; width: number; height: number }): boolean {
  return s.phone && s.width >= LANDSCAPE_WIDTH && s.height < PHONE_SHORT;
}

/** Where the bar's entries lead; More opens a sheet in place. */
export type BarPlace = 'sessions' | 'todo' | 'inbox' | 'more';

export interface BarEntry {
  place: BarPlace;
  /** The page it opens; null for More, which opens its sheet. */
  path: string | null;
  /**
   * The count it carries: what needs the owner (lib/needs-you.ts), the Inbox's unread notifications,
   * counted as the column counts them (features/todo/todo-badge.tsx, features/inbox/inbox-badge.tsx).
   */
  count: 'open' | 'unread' | null;
}

/** The bar's four entries, in order, with the count each carries. */
export const BAR_ENTRIES: readonly BarEntry[] = [
  { place: 'sessions', path: '/sessions', count: null },
  { place: 'todo', path: '/todo', count: 'open' },
  { place: 'inbox', path: '/inbox', count: 'unread' },
  { place: 'more', path: null, count: null },
];

/** The entry the page in view belongs to: a session's and a team's are under Sessions, the rest More. */
export function barPlace(pathname: string): BarPlace {
  if (pathname === '/' || /^\/(sessions|terminals|s|team)(\/|$)/.test(pathname)) return 'sessions';
  if (/^\/todo(\/|$)/.test(pathname)) return 'todo';
  if (/^\/inbox(\/|$)/.test(pathname)) return 'inbox';
  return 'more';
}

/** Whether a session is open on the Sessions page: its chat or its terminal fills the screen. */
export const sessionOpen = (pathname: string): boolean =>
  /^\/(sessions|terminals)\/[^/]+/.test(pathname);

/** The pages the bar itself holds; More lists the others. */
export const BAR_PAGES: readonly SidebarItem[] = ['sessions', 'todo', 'inbox'];

/** Each page More may list, and its address. Settings has its own entry, last before Refresh. */
const PAGE_PATH: Partial<Record<SidebarItem, string>> = {
  board: '/everything',
  calendar: '/calendar',
  routines: '/routines',
  improvements: '/improvements',
  vault: '/vault',
  map: '/map',
  skills: '/skills',
  days: '/days',
  projects: '/projects',
  usage: '/usage',
  blocked: '/blocked',
  data: '/data',
  storage: '/storage',
  trash: '/trash',
  guide: '/guide',
};

export type MoreAction =
  | 'newSession'
  | 'search'
  | 'palette'
  | 'master'
  | 'helper'
  | 'settings'
  | 'theme'
  | 'refresh';

export type MoreEntry =
  | { kind: 'action'; id: MoreAction }
  | { kind: 'page'; page: SidebarItem; path: string };

/**
 * What the bar's More sheet lists, in two groups. Pages: Search and Settings first, then the pages
 * the mode shows that the bar does not hold (in the column's order) and the Master agent. Actions:
 * New session, the helper, the palette (⌘K at a desk; a phone has no key for it), the theme and
 * Refresh (no stock part gives pull to refresh). The column's rules say which of them show.
 */
export function moreGroups(
  ctx: ModeContext,
  on: { master: boolean; helper: boolean },
): { id: 'pages' | 'actions'; entries: MoreEntry[] }[] {
  const pages: MoreEntry[] = [];
  if (columnShows('search', ctx)) pages.push({ kind: 'action', id: 'search' });
  pages.push({ kind: 'action', id: 'settings' });
  for (const page of SIDEBAR_ITEMS) {
    const path = PAGE_PATH[page];
    if (!path || BAR_PAGES.includes(page) || !columnShows(page, ctx)) continue;
    pages.push({ kind: 'page', page, path });
  }
  if (on.master && columnShows('master', ctx)) pages.push({ kind: 'action', id: 'master' });
  const actions: MoreEntry[] = [{ kind: 'action', id: 'newSession' }];
  if (on.helper && columnShows('helper', ctx)) actions.push({ kind: 'action', id: 'helper' });
  actions.push({ kind: 'action', id: 'palette' });
  // The column's theme button, as its foot offers it.
  if (columnShows('theme', ctx)) actions.push({ kind: 'action', id: 'theme' });
  actions.push({ kind: 'action', id: 'refresh' });
  return [
    { id: 'pages', entries: pages },
    { id: 'actions', entries: actions },
  ];
}

/** Everything More lists, in its order. */
export const moreEntries = (
  ctx: ModeContext,
  on: { master: boolean; helper: boolean },
): MoreEntry[] => moreGroups(ctx, on).flatMap((g) => g.entries);

/**
 * How much shorter than the layout the visible part of the page must be before the on-screen
 * keyboard counts as up (px): more than a browser's toolbars take, less than any keyboard.
 */
export const KEYBOARD_MIN = 150;

/** Whether the on-screen keyboard is up: the visual viewport is that much shorter than the layout. */
export function keyboardUp(layoutHeight: number, visualHeight: number): boolean {
  return layoutHeight - visualHeight > KEYBOARD_MIN;
}

/**
 * Whether the bar hides: while the keyboard is up, while a chat's message box has the focus, and on
 * a phone on its side while a session is open, whose header has the way back.
 */
export function barHidden(s: {
  keyboard: boolean;
  boxFocused: boolean;
  landscapeSession?: boolean;
}): boolean {
  return s.keyboard || s.boxFocused || s.landscapeSession === true;
}

export interface ShellParts {
  /** The column (components/app-sidebar.tsx) and its drawer. */
  sidebar: boolean;
  /** The sidebar's toggle in the header. */
  toggle: boolean;
  /** The bottom bar (components/phone-bar.tsx). */
  bar: boolean;
  /** The page's box beside the column (the stock SidebarInset's class). */
  inset: string;
}

const INSET = 'min-w-0 bg-transparent';

/**
 * A page shown without the column, the bars and the app-wide keys that lead to other pages: the
 * needs-you panel and quick capture, each shown by a small window of its own.
 */
export const barePage = (pathname: string): boolean => /^\/(panel|capture)\/?$/.test(pathname);

/**
 * The shell's parts: at a desk the column, its toggle and the page beside it, as before; on a
 * phone no column and no toggle, the bar at the bottom, and the page kept clear of it. None of them
 * around a `bare` page.
 */
export function shellParts(phone: boolean, bare = false): ShellParts {
  if (bare) return { sidebar: false, toggle: false, bar: false, inset: INSET };
  if (!phone) return { sidebar: true, toggle: true, bar: false, inset: INSET };
  return { sidebar: false, toggle: false, bar: true, inset: `${INSET} pb-(--phone-bar)` };
}
