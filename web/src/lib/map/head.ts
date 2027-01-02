// What stands in a region's head, and where: a dot in its colour, of a team its sign, its name as far as there is room,
// how many sessions it has, and at the right how many wait for the person. Nothing of it lies on
// another, whatever the name's length and however little of the region is in the window. Pure: who
// draws says how wide words are (features/map/map-canvas.ts). docs/map.md.
import { REGION_HEAD, REGION_PAD } from '@shared/map-layout';
import type { MapRegion } from './scene';

/** A name cut to fewer letters than this hardly says which it is: its number makes room. */
const SHORT_NAME = 12;
/** From this zoom on a head has its dot and its number, of a team's the dot always. */
const ROOMY_FROM = 0.28;
export const HEAD_DOT = 8;
/** The sign of a team, in place of the dot where there is room: as on its heading in the list. */
export const HEAD_SIGN = 14;
/** From this zoom on a head is as high as a line of text, and the sign is no smudge. */
const SIGN_FROM = 16 / REGION_HEAD;
export const HEAD_WAITS = 8;

/** Words with their left and right edge. */
export interface Said {
  text: string;
  x: number;
  end: number;
}

export interface Head {
  /** The dot, or as wide as HEAD_SIGN a team's sign; null: no room, or too far out. */
  dot: { x: number; end: number } | null;
  name: Said;
  facts: Said | null;
  /** How many wait, and the middle of the mark before it. */
  waits: (Said & { mark: number }) | null;
}

/** How wide words are in the name's, the facts' and the waiting number's letters. */
export interface HeadWords {
  wide: (text: string, as: 'name' | 'facts' | 'waits') => number;
  /** The name cut to a width, with an ellipsis; empty where not one letter fits. */
  cut: (name: string, width: number) => string;
}

/** The head of a region that is in the window from `left` to `right`; `paused` is the word for it. */
export function headOf(
  r: Pick<MapRegion, 'kind' | 'name' | 'count' | 'waits' | 'paused' | 'pad'>,
  { left, right, zoom, paused }: { left: number; right: number; zoom: number; paused: string },
  { wide, cut }: HeadWords,
): Head {
  // Where all screens show the name begins over the first tile's words.
  const pad =
    r.pad === undefined
      ? Math.max(3, REGION_PAD * Math.min(1, zoom))
      : Math.min(REGION_PAD, r.pad * zoom + 4);
  const start = left + pad;
  let end = right - pad;
  let waits: Head['waits'] = null;
  if (r.waits > 0) {
    const text = String(r.waits);
    const x = end - wide(text, 'waits');
    waits = { text, x, end, mark: x - 9 };
    end = x - 19;
  }
  const roomy = zoom >= ROOMY_FROM;
  // What waits comes first: the mark before it stood on the dot of a region's corner.
  const sign = r.kind === 'team' && zoom >= SIGN_FROM ? HEAD_SIGN : HEAD_DOT;
  const dot =
    (r.kind === 'team' || roomy) && start + sign <= end ? { x: start, end: start + sign } : null;
  const x = dot ? dot.end + 6 : start;
  const said = roomy ? [r.paused ? paused : null, String(r.count)].filter(Boolean).join(' · ') : '';
  const factsWide = said ? wide(said, 'facts') + 10 : 0;
  let name = cut(r.name, Math.max(0, end - x - factsWide));
  let facts = said;
  // With a corner of the region in the window the name has the room alone: the number beside it
  // ran into what waits.
  const short = name !== r.name && name.length < SHORT_NAME;
  if (facts && (short || end - x < factsWide)) {
    facts = '';
    name = cut(r.name, Math.max(0, end - x));
  }
  const after = x + wide(name, 'name');
  return {
    dot,
    name: { text: name, x, end: after },
    facts: facts ? { text: facts, x: after + 8, end: after + 8 + wide(facts, 'facts') } : null,
    waits,
  };
}
