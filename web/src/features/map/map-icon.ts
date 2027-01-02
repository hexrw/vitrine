// A session's mark for the map's canvas, which knows no component: the drawing its card has
// (api/icons.ts, components/icon-mark.tsx) as an image in its colour, made once for each. An icon was
// asked for by the card that showed it, so a hand that lifts its region finds it there.
import { defaultGlyph, markLook } from '@shared/icons';
import { glyphNow } from '@/api/icons';
import { glyphSource, letterGlyph, type MarkOf } from '@/lib/icons';

const made = new Map<string, HTMLImageElement>();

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
    image.src = glyphSource(glyph ?? letterGlyph(letter), colour);
    made.set(id, image);
  }
  return { own: !!glyph, image: image.complete && image.naturalWidth > 0 ? image : null };
}
