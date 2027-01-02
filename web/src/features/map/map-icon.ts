// A session's mark for the map's canvas, which knows no component: the drawing its card has
// (api/icons.ts, components/icon-mark.tsx) as an image in its colour, made once for each. What is not
// there yet is asked for as it is drawn, and whoever drew it hears when it came (`onMarks`).
import { defaultGlyph, markLook } from '@shared/icons';
import { glyphNow, onGlyphs } from '@/api/icons';
import { glyphSource, letterGlyph, type MarkOf } from '@/lib/icons';

const made = new Map<string, HTMLImageElement>();
const waiting = new Set<() => void>();

/** Calls `fn` when a mark can be drawn that could not before; returns how to stop that. */
export function onMarks(fn: () => void): () => void {
  waiting.add(fn);
  const off = onGlyphs(fn);
  return () => {
    waiting.delete(fn);
    off();
  };
}

/** `own`: an icon that was chosen, else the letter. No image yet: it is on its way, a frame or two. */
export function markImage(
  mark: MarkOf,
  colour: string,
): { own: boolean; image: HTMLImageElement | null } {
  const look = markLook(mark.icon, mark.label, mark.seed);
  const glyph = look.kind === 'icon' ? glyphNow(look.name) : null;
  const letter = defaultGlyph(mark.label);
  const id = `${look.kind === 'icon' && glyph ? look.name : letter} ${colour}`;
  let image = made.get(id);
  if (!image) {
    image = new Image();
    image.onload = () => {
      for (const fn of waiting) fn();
    };
    image.src = glyphSource(glyph ?? letterGlyph(letter), colour);
    made.set(id, image);
  }
  return { own: !!glyph, image: image.complete && image.naturalWidth > 0 ? image : null };
}
