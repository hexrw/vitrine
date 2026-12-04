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
 * The mark: a glass display case seen from the front. An arched case on a
 * plinth, one exhibit standing inside, and the glint that says it is glass.
 * Drawn on a 32-unit grid so it lands on whole pixels at 16 and 32 px.
 */
export const MARK = {
  viewBox: '0 0 32 32',
  /** Fills the box with the drawing (whose own centre is at 16, 17.4). */
  fit: 'translate(16 16) scale(1.2) translate(-16 -17.4)',
  /** The case: two sides and the arch over them (stroked). */
  case: 'M8.5 26V13.5a7.5 7.5 0 0 1 15 0V26',
  caseWidth: 2.5,
  /** The plinth it stands on (filled). */
  plinth: 'M4.5 25.25h23a1.75 1.75 0 0 1 0 3.5h-23a1.75 1.75 0 0 1 0-3.5Z',
  /** The exhibit: a cut stone on the case's floor (filled). */
  exhibit: 'M16 17.4l3.6 3.6-3.6 3.6-3.6-3.6Z',
  /** The glint across the glass (stroked). */
  glint: 'M12.1 15.2l2.6-3.9',
  glintWidth: 2,
} as const;

const BLUE = '#0071e3';
const BLUE_DARK = '#0a84ff';
const BADGE = '#ff9500';

/** The mark as SVG markup, in the app's blue, with an orange count badge when something waits. */
export function faviconSvg(waiting: number): string {
  const badge = badgeText(waiting);
  const shapes = [
    `<path d="${MARK.case}" fill="none" stroke="currentColor" stroke-width="${MARK.caseWidth}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="${MARK.plinth}" fill="currentColor"/>`,
    `<path d="${MARK.exhibit}" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>`,
    `<path d="${MARK.glint}" fill="none" stroke="currentColor" stroke-width="${MARK.glintWidth}" stroke-linecap="round"/>`,
  ];
  const style = `<style>svg{color:${BLUE}}@media (prefers-color-scheme:dark){svg{color:${BLUE_DARK}}}</style>`;
  const dot = badge
    ? `<circle cx="24" cy="8" r="8" fill="${BADGE}" stroke="#fff" stroke-width="1.5"/><text x="24" y="11.6" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="${badge.length > 1 ? 8.5 : 11}" font-weight="700" fill="#fff">${badge}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK.viewBox}">${style}<g transform="${MARK.fit}">${shapes.join('')}</g>${dot}</svg>`;
}

/**
 * The stock sidebar keeps its state in a cookie. Without one it starts open on
 * a wide window and folded to its icon rail on a narrower one (under `wide` px).
 */
export function sidebarOpenFromCookie(
  cookie: string,
  width = Number.POSITIVE_INFINITY,
  wide = 1024,
): boolean {
  const value = /(?:^|;\s*)sidebar_state=(true|false)/.exec(cookie)?.[1];
  if (value) return value === 'true';
  return width >= wide;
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

/** A card's height with its 1px border, by its row. */
export function cardHeight(density: Density, row: RowSize): number {
  const size = CARD_SIZE[density];
  const frame =
    density === 'compact' || row === 'bare' ? 0 : row === 'tall' ? size.media : size.short;
  return frame + size.body + 2;
}
