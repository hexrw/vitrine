// A session's or a project's mark, at every size, from what the server sends: its chosen icon on a
// tile of its colour, or, until one is chosen (or while its drawing cannot be had), the default:
// the first letter in a thin grey ring, so a chosen one stands out. The drawing comes through
// the server only (api/icons.ts) and draws as a mask image (app.css, `[data-icon-mark]`).
// Decorative: what it marks is named beside it.
import { defaultGlyph, type MarkLook, markLook } from '@shared/icons';
import type { IconChoice } from '@shared/types';
import type { CSSProperties } from 'react';
import { useGlyph } from '@/api/icons';
import { glyphUrl, inkOf, letterUrl } from '@/lib/icons';
import { cn } from '@/lib/utils';

/**
 * Sizes: in a line of words (14 px, where a chosen icon is the drawing alone: on a tile it would be a
 * few pixels), a heading or a picker's line, the bar, a page's heading, a picker's preview.
 */
const SIZE = {
  line: 'size-[0.875rem]',
  xs: 'size-4',
  sm: 'size-5',
  md: 'size-7',
  lg: 'size-10',
} as const;

export interface IconMarkProps {
  icon?: IconChoice | null;
  /** What it marks, named: its first letter is the default's. */
  label: string | null | undefined;
  /** What the default's colour is derived from: an id, a project's name. */
  seed: string;
  size?: keyof typeof SIZE;
  className?: string;
}

export function IconMark({ icon, label, seed, size = 'md', className }: IconMarkProps) {
  return (
    <Mark
      look={markLook(icon, label, seed)}
      size={size}
      className={className}
      glyphLabel={defaultGlyph(label)}
    />
  );
}

/** A look drawn: the picker's preview draws one before it is chosen. */
export function Mark({
  look,
  size = 'md',
  className,
  glyphLabel,
}: {
  look: MarkLook;
  size?: keyof typeof SIZE;
  className?: string;
  /** The letter to fall back to when an icon cannot draw (the default's own when absent). */
  glyphLabel?: string;
}) {
  const glyph = useGlyph(look.kind === 'icon' ? look.name : null);
  const drawn = look.kind === 'icon' && glyph !== null;
  // A default's letter is drawn too, as an image: it stays out of the text around the mark.
  const url = drawn
    ? glyph && glyphUrl(glyph)
    : letterUrl(look.kind === 'default' ? look.glyph : (glyphLabel ?? '·'));
  return (
    <span
      data-icon-mark={drawn ? 'icon' : 'default'}
      data-icon-size={size}
      aria-hidden="true"
      className={cn(SIZE[size], className)}
      style={{ color: inkOf(look.color) }}
    >
      {url && <span data-icon-glyph="" style={{ '--glyph': url } as CSSProperties} />}
    </span>
  );
}
