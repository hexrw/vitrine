// Where the map opens on a phone: not on all of it, whose tiles would be a few px wide, but on one
// region at the window's width. Plain data. docs/map.md, "On a phone".
import type { Size } from '../zoom';
import { type Camera, centred, filled } from './camera';
import { MID_FROM } from './levels';
import { type MapNode, nextWaiting, type Scene } from './scene';

/**
 * The region of the session that has waited longest for the person, else of the one that last did
 * something, as wide as the window: three cards side by side. A wider one shows as many of its
 * cards, that session's among them. Null: no session is on the map.
 */
export function firstLook(scene: Scene, size: Size): Camera | null {
  const newest = scene.nodes.reduce<MapNode | null>(
    (last, n) => (last && last.at >= n.at ? last : n),
    null,
  );
  const node = nextWaiting(scene.nodes, null) ?? newest;
  const region = node && scene.region.get(node.region);
  if (!node || !region) return null;
  const zoom = Math.min(1, Math.max(MID_FROM, size.width / region.rect.w));
  return filled(centred(node.rect, zoom, size), region.rect, size, 0);
}
