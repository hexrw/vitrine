// The map on a phone: where it opens, and where a tap on a tile that is too small for a finger goes.
// Not to all of it, whose tiles would be a few px wide, but to one region at the window's width. And
// what of the map stays in sight over a session's sheet. Plain data. docs/map.md, "On a phone".
import { NODE_GAP, NODE_W, REGION_PAD } from '@shared/map-layout';
import type { Size } from '../zoom';
import { type Camera, centred, filled, reveal } from './camera';
import { MID_FROM } from './levels';
import { type MapNode, nextWaiting, type Scene } from './scene';

/** A region of three cards side by side: nearer than that a phone shows too little of the map. */
const THREE_WIDE = 3 * NODE_W + 2 * NODE_GAP + 2 * REGION_PAD;
/** A finger hits nothing that is narrower. */
const FINGER = 44;

/** Whether a tile is too narrow for a finger to mean it. */
export const tooSmall = (zoom: number): boolean => NODE_W * zoom < FINGER;

/**
 * This session's region as wide as the window, three cards side by side and no nearer; of a wider one
 * as many of its cards, this one among them. Where the region leaves room the map round it shows.
 */
export function lookAt(scene: Scene, node: MapNode, size: Size): Camera | null {
  const region = scene.region.get(node.region);
  if (!region) return null;
  const wide = Math.max(THREE_WIDE, region.rect.w);
  const zoom = Math.min(1, Math.max(MID_FROM, size.width / wide));
  const there = filled(centred(node.rect, zoom, size), region.rect, size, 0);
  return filled(there, scene.bounds, size, 0);
}

/** Of the session that has waited longest for the person, else of the one that last did something. */
export function firstLook(scene: Scene, size: Size): Camera | null {
  const newest = scene.nodes.reduce<MapNode | null>(
    (last, n) => (last && last.at >= n.at ? last : n),
    null,
  );
  const node = nextWaiting(scene.nodes, null) ?? newest;
  return node && lookAt(scene, node, size);
}

/** The head of a card, which says whose it is: its mark, its state and a title of two lines, in px. */
const HEAD = 64;
/** A strip lower than this shows no head. */
const LEAST_STRIP = 40;

/**
 * The same zoom, moved by the least that shows the head of this card in the strip that is left above
 * its sheet, so high in px: the card in sight there is the one the sheet is about.
 */
export function overSheet(cam: Camera, node: MapNode, width: number, strip: number): Camera {
  if (strip < LEAST_STRIP) return cam;
  const { rect } = node;
  const head = { ...rect, h: Math.min(rect.h, HEAD / cam.zoom) };
  return reveal(cam, head, { width, height: strip }, 8);
}

/** What a session says without its state, where that stands over it already: "Permission prompt". */
export function withoutState(text: string, word: string): string {
  const rest = text.startsWith(word) ? text.slice(word.length).replace(/^[\s·:]+/, '') : text;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
