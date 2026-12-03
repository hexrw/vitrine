// How a screenshot is hung: its frame on the wall, the files it is drawn from, and how it opens.
import type { Item } from '@shared/types';
import { fileUrl, thumbSize } from './files';

type Shot = Pick<Item, 'width' | 'height' | 'objectKey' | 'thumbKey'>;

/**
 * Every tile on the wall has one frame, width over height: a desktop
 * screenshot's own shape (1440 by 900), so the tiles of a section line up in a
 * regular grid whatever each shot's size.
 */
export const TILE_RATIO = 1.6;
/** Narrower than this (px), a shot is a phone screen or an element crop: never enlarged. */
export const SMALL = 640;
/** Wider than the frame by this much, a shot is a strip: shown whole rather than cut at the ends. */
const STRIP = 1.4;
/** Deeper than the frame by this much, a desktop shot is a page shown from its top. */
const DEEP = 1.25;
/** A narrow shot this many times taller than wide is a long phone page, not one screen. */
const LONG_PHONE = 2.5;

export type TileFit =
  /** Fills the frame, cut to it from the top: an ordinary desktop screenshot. */
  | 'fill'
  /** A deeper page: fills the frame's width and shows its top. */
  | 'page'
  /** A phone screen, a small crop or a strip: whole, centred, never enlarged. */
  | 'center'
  /** A long phone page: at its own width (never enlarged), from the top. */
  | 'column';

export interface TileView {
  fit: TileFit;
  /** The picture runs on well below the frame: the tile says "Full page". */
  fullPage: boolean;
}

/** How a shot sits in the uniform tile frame. */
export function tileView(shot: Pick<Item, 'width' | 'height'>): TileView {
  const { width, height } = shot;
  if (!width || !height) return { fit: 'fill', fullPage: false };
  const ratio = width / height;
  if (ratio > TILE_RATIO * STRIP) return { fit: 'center', fullPage: false };
  if (width < SMALL) {
    return height > width * LONG_PHONE
      ? { fit: 'column', fullPage: true }
      : { fit: 'center', fullPage: false };
  }
  if (ratio < TILE_RATIO / DEEP) return { fit: 'page', fullPage: ratio < 1 };
  return { fit: 'fill', fullPage: false };
}

export interface ShotSources {
  src: string;
  /** The thumbnail and the original, when the thumbnail is only a smaller copy. */
  srcSet?: string;
}

/**
 * The files a tile is drawn from. The thumbnail first; the original beside it
 * when the thumbnail is the same picture, smaller, so a wide tile stays sharp.
 */
export function shotSources(shot: Shot): ShotSources | null {
  const { thumbKey, objectKey, width, height } = shot;
  if (!thumbKey) return objectKey ? { src: fileUrl(objectKey) } : null;
  const src = fileUrl(thumbKey);
  const thumb = thumbSize(width, height);
  if (!objectKey || !thumb || !width || !height) return { src };
  const cut = height > Math.trunc(width * 1.25);
  if (cut || thumb.width >= width) return { src };
  return { src, srcSet: `${src} ${thumb.width}w, ${fileUrl(objectKey)} ${width}w` };
}

export type Zoom = 'fit' | 'width' | 'actual';

/**
 * How the lightbox first shows a shot in a `vw` by `vh` area: whole, or, for a
 * page so long that showing it whole would shrink it below half the size it
 * has across the screen, at the screen's width to scroll down.
 */
export function initialZoom(
  width: number | null,
  height: number | null,
  vw: number,
  vh: number,
): Zoom {
  if (!width || !height || vw <= 0 || vh <= 0) return 'fit';
  const across = Math.min(1, vw / width);
  const whole = Math.min(across, vh / height);
  return whole < across * 0.5 ? 'width' : 'fit';
}
