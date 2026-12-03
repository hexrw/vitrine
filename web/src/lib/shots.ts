// How a screenshot is hung: its frame on the wall, the files it is drawn from, and how it opens.
import type { Item } from '@shared/types';
import { fileUrl, thumbSize } from './files';

type Shot = Pick<Item, 'width' | 'height' | 'objectKey' | 'thumbKey'>;

/** The tallest frame a tile gets, width over height: the depth a thumbnail is cut to (see thumbSize). */
export const TALLEST = 0.8;
const UNKNOWN = 1.6;

export interface ShotFrame {
  /** Width over height of the tile's frame. */
  ratio: number;
  /** The picture is deeper than its frame and shown from the top. */
  cropped: boolean;
}

/** A frame in the shot's own shape; a long page is shown to the depth of its thumbnail. */
export function shotFrame(shot: Shot): ShotFrame {
  const { width, height } = shot;
  if (!width || !height) return { ratio: UNKNOWN, cropped: false };
  const ratio = width / height;
  if (ratio < TALLEST) return { ratio: TALLEST, cropped: true };
  return { ratio: Math.round(ratio * 1000) / 1000, cropped: false };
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
