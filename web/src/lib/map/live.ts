// Which sessions show their chat or their screen on the map, live, and how the page asks for them
// (docs/map.md): the chosen one, those that wait for the owner, then those nearest the middle of the
// window, twelve at most. Plain data.
import type { Rect } from '@shared/map-layout';
import { type Spot, touches } from './view';

/** As many as the server follows for one page (src/core/map/preview.ts). */
export const MOST_LIVE = 12;

export interface Live {
  /** Hosted sessions that show their conversation, and those that show their terminal. */
  chat: readonly string[];
  screen: readonly string[];
}

/** The ones to follow out of those in this part of the map. */
export function liveIn<T extends Spot & { waits: boolean }>(
  nodes: readonly T[],
  part: Rect,
  chosen: string | null,
  most = MOST_LIVE,
): T[] {
  const middle = { x: part.x + part.w / 2, y: part.y + part.h / 2 };
  const far = ({ rect: r }: T) => Math.hypot(r.x + r.w / 2 - middle.x, r.y + r.h / 2 - middle.y);
  const rank = (n: T) => (n.key === chosen ? 0 : n.waits ? 1 : 2);
  return nodes
    .filter((n) => touches(n.rect, part))
    .map((n) => ({ n, rank: rank(n), far: far(n) }))
    .sort((a, b) => a.rank - b.rank || a.far - b.far)
    .slice(0, most)
    .map(({ n }) => n);
}

/**
 * The stream's address for them; null for none. The same ones in any order give the same address,
 * so a stream stays open while only the order changed.
 */
export function previewsPath({ chat, screen }: Live): string | null {
  const part = (name: string, ids: readonly string[]) =>
    ids.length > 0 ? [`${name}=${[...ids].sort().map(encodeURIComponent).join(',')}`] : [];
  const query = [...part('chat', chat), ...part('screen', screen)];
  return query.length > 0 ? `/api/map/previews?${query.join('&')}` : null;
}

/** A terminal's row with a frame or a rule in it: cut at the card's edge, never wrapped. */
export const keepsItsRow = (row: string): boolean => /[│┃┌┐└┘├┤┬┴┼╭╮╰╯]|[─━═]{8}/.test(row);
