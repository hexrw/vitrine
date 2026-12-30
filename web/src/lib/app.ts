// The app around the pages: theme, window title, icon, sidebar state and card grids.
import type { Density, Theme } from '@shared/types';

export type Scheme = 'light' | 'dark';

/** The colour scheme a theme setting shows. */
export function resolveTheme(theme: Theme, systemDark: boolean): Scheme {
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return theme;
}

/** "(2) Settings – Vitrine": the page, after how many sessions wait on the owner. */
export function documentTitle(page: string | null, waiting: number): string {
  const base = page ? `${page} – Vitrine` : 'Vitrine';
  return waiting > 0 ? `(${waiting}) ${base}` : base;
}

/** The number on the icon's badge; null when nothing waits. */
export function badgeText(waiting: number): string | null {
  if (waiting <= 0) return null;
  return waiting > 9 ? '9+' : String(waiting);
}

/**
 * The mark: a V cut through a rounded square from its top edge, so the piece
 * left between the arms stands in the case like an exhibit. Drawn on a 32-unit
 * grid: the V's foot lands on whole pixels at 16 and 32 px. The other
 * candidates and how to switch to one are in `design/logo/`;
 * `scripts/render-icons.mjs` makes `favicon.svg` and the app icons from this.
 */
export const MARK = {
  viewBox: '0 0 32 32',
  /** The rounded square; its top edge is straight from x 7 to 25, where the V leaves it. */
  tile: 'M25 0C29 0 32 3 32 7V25C32 29 29 32 25 32H7C3 32 0 29 0 25V7C0 3 3 0 7 0Z',
  /** The V, open at the top edge. */
  v: 'M7 0H12.4L16 13.4L19.6 0H25L18 26H14Z',
  /** The piece between the arms, which the app icons tint lighter, like glass. */
  exhibit: 'M12.4 0H19.6L16 13.4Z',
} as const;

const BLUE = '#0071e3';
const BLUE_DARK = '#0a84ff';
const BADGE = '#ff9500';

/** The mark as SVG markup, in the app's blue, with an orange count badge when something waits. */
export function faviconSvg(waiting: number): string {
  const badge = badgeText(waiting);
  const style = `<style>.t{fill:${BLUE}}@media (prefers-color-scheme:dark){.t{fill:${BLUE_DARK}}}</style>`;
  const dot = badge
    ? `<circle cx="24" cy="8" r="8" fill="${BADGE}" stroke="#fff" stroke-width="1.5"/><text x="24" y="11.6" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="${badge.length > 1 ? 8.5 : 11}" font-weight="700" fill="#fff">${badge}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK.viewBox}">${style}<path class="t" d="${MARK.tile}"/><path d="${MARK.v}" fill="#fff"/>${dot}</svg>`;
}

/** From this width of window (px) the sessions list stands beside the page by itself. */
export const LIST_BESIDE = 896;

/**
 * Whether the column with the sessions list is open. The stock sidebar keeps what the person chose
 * in a cookie, and that holds at every width. Without a choice the window's width says: at about
 * half a screen the list would take the room of the page beside it, so it starts folded there.
 */
export function sidebarOpen(chosen: boolean | null, width: number): boolean {
  return chosen ?? width >= LIST_BESIDE;
}

/** What the person chose by folding or unfolding the column, from the page's cookies. */
export function sidebarChoice(cookie: string): boolean | null {
  const value = /(?:^|;\s*)sidebar_state=(true|false)/.exec(cookie)?.[1];
  return value ? value === 'true' : null;
}

/** How many cards of at least `min` px fit across `width` px with `gap` between them. */
export function gridColumns(width: number, min: number, gap: number): number {
  if (width <= 0) return 1;
  return Math.max(1, Math.floor((width + gap) / (min + gap)));
}

/**
 * Card sizes per density, in px. Cards fill the grid's columns (at least `min` wide) and
 * every card in a row is the same height. A comfortable card is a frame over two lines
 * (`body`): `media` tall in a row where a card has pictures, a `short` strip of words in a
 * row where one has words, none in a row with neither. A compact card is a single row with
 * a thumbnail.
 */
export const CARD_SIZE: Record<
  Density,
  { media: number; short: number; body: number; min: number; gap: number }
> = {
  comfortable: { media: 116, short: 56, body: 80, min: 232, gap: 12 },
  compact: { media: 0, short: 0, body: 60, min: 248, gap: 8 },
};

/** How tall a row of cards is: with pictures in it, with words, or with neither. */
export type RowSize = 'tall' | 'short' | 'bare';

/** A size given in px at the usual 16 px root, as rem: it grows with Text size. */
export const rem = (px: number): string => `${px / 16}rem`;

/** A card's height with its 1px border, by its row. */
export function cardHeight(density: Density, row: RowSize): number {
  const size = CARD_SIZE[density];
  const frame =
    density === 'compact' || row === 'bare' ? 0 : row === 'tall' ? size.media : size.short;
  return frame + size.body + 2;
}
