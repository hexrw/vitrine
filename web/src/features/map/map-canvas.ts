// What the map's canvas shows, drawn from nothing each time something moved: the regions with their
// names, the lines, a tile for every session that is no card in the page, and last what waits for
// the person. Names and marks keep their size at every zoom. Nothing here measures the page. What a
// line joins and which are drawn is lib/map/lines.ts; the colours are map-paint.ts.
import type { Rect } from '@shared/map-layout';
import type { Camera } from '@/lib/map/camera';
import { rectInWindow, seenOf, toWindow } from '@/lib/map/camera';
import type { Bundle, MapLine, Relation } from '@/lib/map/lines';
import type { MapNode, MapRegion, Scene } from '@/lib/map/scene';
import { edgeToward, inflate, seen } from '@/lib/map/view';
import type { Shape } from '@/lib/state-shape';
import type { Point, Size } from '@/lib/zoom';
import type { Paint } from './map-paint';

export interface Drawing {
  scene: Scene;
  paint: Paint;
  /** Those that are cards in the page: no tile for them. */
  cards: ReadonlySet<string>;
  /** Single lines, or while far those between two regions as one. */
  lines: readonly MapLine[];
  bundles: readonly Bundle[];
  /** What a line of the chosen session says; null: lines carry no words. */
  words: ((line: MapLine) => string) | null;
  /** The chosen session: a ring round it. */
  focus: string | null;
  /** Those not dimmed while something is chosen or searched; null: none is dimmed. */
  lit: ReadonlySet<string> | null;
  /** The word for a team that is held. */
  paused: string;
}

const DIM = 0.35;
const NAME_PX = 13;
/** A region narrower than this on the screen has no name. */
const NAMED_FROM = 80;
/** A tile narrower than this is its mark alone. */
const TILE_FROM = 24;
const DASHED: ReadonlySet<Relation> = new Set(['files']);
const DOTTED: ReadonlySet<Relation> = new Set(['branch']);

type Ctx = CanvasRenderingContext2D;

const box = (ctx: Ctx, r: Rect, radius: number) => {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
};
const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** A state's mark, as components/state-shape.tsx draws it, `size` px wide. */
function mark(ctx: Ctx, paint: Paint, shape: Shape, at: Point, size: number): void {
  const r = size / 2;
  ctx.beginPath();
  ctx.lineWidth = Math.max(1, size * 0.18);
  switch (shape) {
    case 'waiting':
      ctx.moveTo(at.x, at.y - r * 1.3);
      ctx.lineTo(at.x + r * 1.3, at.y);
      ctx.lineTo(at.x, at.y + r * 1.3);
      ctx.lineTo(at.x - r * 1.3, at.y);
      ctx.closePath();
      ctx.fillStyle = paint.waiting;
      ctx.fill();
      return;
    case 'working':
      ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
      ctx.fillStyle = paint.busy;
      ctx.fill();
      return;
    case 'failed':
      ctx.moveTo(at.x - r, at.y - r);
      ctx.lineTo(at.x + r, at.y + r);
      ctx.moveTo(at.x + r, at.y - r);
      ctx.lineTo(at.x - r, at.y + r);
      ctx.strokeStyle = paint.failed;
      ctx.stroke();
      return;
    case 'asleep':
      ctx.moveTo(at.x - r, at.y);
      ctx.lineTo(at.x + r, at.y);
      ctx.strokeStyle = paint.quiet;
      ctx.stroke();
      return;
    default:
      ctx.arc(at.x, at.y, r * 0.85, 0, Math.PI * 2);
      ctx.strokeStyle = paint.quiet;
      ctx.stroke();
      if (shape === 'elsewhere') {
        ctx.beginPath();
        ctx.arc(at.x, at.y, r * 0.35, 0, Math.PI * 2);
        ctx.fillStyle = paint.quiet;
        ctx.fill();
      }
  }
}

/** Names cut to a width, kept: measuring is the slow part of a canvas's text. */
const cuts = new Map<string, string>();
function cut(ctx: Ctx, text: string, width: number): string {
  const key = `${ctx.font} ${Math.round(width)} ${text}`;
  const known = cuts.get(key);
  if (known !== undefined) return known;
  let short = text;
  if (ctx.measureText(text).width > width) {
    let [least, most] = [0, text.length];
    while (least < most) {
      const mid = Math.ceil((least + most) / 2);
      if (ctx.measureText(`${text.slice(0, mid)}…`).width <= width) least = mid;
      else most = mid - 1;
    }
    short = least > 0 ? `${text.slice(0, least).trimEnd()}…` : '';
  }
  if (cuts.size > 4000) cuts.clear();
  cuts.set(key, short);
  return short;
}

/** A region's ground, and for a team its edge in the team's colour: it is more than a place. */
function region(ctx: Ctx, { paint }: Drawing, r: MapRegion, at: Rect, zoom: number): void {
  box(ctx, at, Math.max(4, Math.min(16, 32 * zoom)));
  ctx.fillStyle = paint.region;
  ctx.fill();
  if (r.kind !== 'team') return;
  ctx.globalAlpha *= 0.55;
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = paint.icon[r.color] ?? paint.edge;
  ctx.stroke();
  ctx.globalAlpha /= 0.55;
}

/** A region's name over its cells, and how many of its sessions wait. */
function head(ctx: Ctx, { paint, paused }: Drawing, r: MapRegion, at: Rect, zoom: number): void {
  if (at.w < NAMED_FROM) return;
  const room = 72 * zoom;
  // Where the head is lower than the letters, they stand half in the gap over the region.
  const y = at.y + (room >= 20 ? room / 2 : (72 - 48) * 0.5 * zoom);
  const pad = Math.min(24 * zoom, 16);
  let [x, end] = [at.x + Math.max(3, pad), at.x + at.w - Math.max(3, pad)];
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if (r.waits > 0) {
    ctx.font = `600 ${NAME_PX}px ${paint.font}`;
    const words = String(r.waits);
    end -= ctx.measureText(words).width;
    ctx.fillStyle = paint.waitingInk;
    ctx.fillText(words, end, y);
    end -= 9;
    mark(ctx, paint, 'waiting', { x: end, y }, 8);
    end -= 10;
  }
  const roomy = zoom >= 0.28;
  ctx.font = `600 ${NAME_PX}px ${paint.font}`;
  if (r.kind === 'team' || roomy) {
    // Its colour, as the list's heading has its icon.
    ctx.beginPath();
    ctx.roundRect(x, y - 4, 8, 8, r.kind === 'computer' ? 1 : 3);
    ctx.fillStyle = paint.icon[r.color] ?? paint.soft;
    ctx.fill();
    x += 14;
  }
  const facts = roomy
    ? [r.paused ? paused : null, String(r.count)].filter(Boolean).join(' · ')
    : '';
  ctx.font = `400 12px ${paint.font}`;
  const factsWide = facts ? ctx.measureText(facts).width + 10 : 0;
  ctx.font = `${r.kind === 'team' ? 600 : 500} ${NAME_PX}px ${paint.font}`;
  const name = cut(ctx, r.name, Math.max(0, end - x - factsWide));
  ctx.fillStyle = paint.ink;
  ctx.fillText(name, x, y);
  if (!facts) return;
  const after = x + ctx.measureText(name).width + 8;
  ctx.font = `400 12px ${paint.font}`;
  ctx.fillStyle = paint.soft;
  ctx.fillText(facts, after, y);
}

function tile(ctx: Ctx, { paint }: Drawing, n: MapNode, at: Rect): void {
  const before = ctx.globalAlpha;
  if (at.w >= TILE_FROM) {
    if (n.faint) ctx.globalAlpha = before * 0.5;
    box(ctx, at, Math.max(2, at.w * 0.08));
    ctx.fillStyle = paint.tile[n.color] ?? paint.card;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = n.blocked ? paint.ink : paint.cardEdge;
    ctx.stroke();
    ctx.globalAlpha = before;
  }
  // What waits is drawn last, over everything (waiting()).
  if (!n.waits) mark(ctx, paint, n.shape, middle(at), Math.max(4, Math.min(12, at.w * 0.2)));
}

/** The point halfway along a curve, and where it bends: a little aside, so two lines part. */
function bend(a: Point, b: Point): { by: Point; half: Point } {
  const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const aside = Math.min(40, long * 0.12);
  const by = {
    x: (a.x + b.x) / 2 - ((b.y - a.y) / long) * aside * 2,
    y: (a.y + b.y) / 2 + ((b.x - a.x) / long) * aside * 2,
  };
  return { by, half: { x: (a.x + 2 * by.x + b.x) / 4, y: (a.y + 2 * by.y + b.y) / 4 } };
}

function curve(
  ctx: Ctx,
  paint: Paint,
  kind: Relation,
  from: Rect,
  to: Rect,
  wide: number,
): { half: Point } {
  const a = edgeToward(from, middle(to), 1);
  const b = edgeToward(to, middle(from), 2);
  const { by, half } = bend(a, b);
  const warns = kind === 'files';
  ctx.strokeStyle = warns ? paint.waitingInk : paint.line;
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = wide;
  ctx.setLineDash(DASHED.has(kind) ? [5, 4] : DOTTED.has(kind) ? [1.5, 3.5] : []);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(by.x, by.y, b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);
  if (kind === 'started') {
    const turn = Math.atan2(b.y - by.y, b.x - by.x);
    const size = 4 + wide * 1.6;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - size * Math.cos(turn - 0.45), b.y - size * Math.sin(turn - 0.45));
    ctx.lineTo(b.x - size * Math.cos(turn + 0.45), b.y - size * Math.sin(turn + 0.45));
    ctx.closePath();
    ctx.fill();
  }
  return { half };
}

/** Words on a small ground of their own: on a line, or a number on several. */
function label(ctx: Ctx, paint: Paint, words: string, at: Point): void {
  ctx.font = `500 12px ${paint.font}`;
  const text = cut(ctx, words, 220);
  const wide = ctx.measureText(text).width + 12;
  box(ctx, { x: at.x - wide / 2, y: at.y - 10, w: wide, h: 20 }, 6);
  ctx.fillStyle = paint.card;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = paint.edge;
  ctx.stroke();
  ctx.fillStyle = paint.ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, at.x, at.y + 0.5);
}

export function drawMap(ctx: Ctx, cam: Camera, size: Size, density: number, d: Drawing): void {
  const { scene, paint, cards, lit, focus } = d;
  const { zoom } = cam;
  ctx.setTransform(density, 0, 0, density, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  const part = seenOf(cam, size);
  const at = (r: Rect) => rectInWindow(cam, r);
  const regions = seen(scene.regions, inflate(part, 48));
  const nodes = seen(scene.nodes, part);
  const litIn = new Set(lit ? [...lit].map((key) => scene.node.get(key)?.region) : []);
  const fade = (on: boolean) => {
    ctx.globalAlpha = on ? 1 : DIM;
  };

  ctx.globalAlpha = 1;
  for (const r of regions) region(ctx, d, r, at(r.rect), zoom);

  const said: { words: string; half: Point }[] = [];
  for (const line of d.lines) {
    const [from, to] = [scene.node.get(line.from), scene.node.get(line.to)];
    if (!from || !to) continue;
    const { half } = curve(ctx, paint, line.kind, at(from.rect), at(to.rect), d.words ? 2 : 1.5);
    if (d.words && said.length < 12) said.push({ words: d.words(line), half });
  }
  for (const b of d.bundles) {
    const [from, to] = [scene.region.get(b.from), scene.region.get(b.to)];
    if (!from || !to) continue;
    const { half } = curve(ctx, paint, b.kind, at(from.rect), at(to.rect), 1.5);
    if (b.count > 1) said.push({ words: String(b.count), half });
  }

  for (const n of nodes) {
    if (cards.has(n.key)) continue;
    fade(!lit || lit.has(n.key));
    tile(ctx, d, n, at(n.rect));
  }
  for (const r of regions) {
    fade(!lit || litIn.has(r.key));
    head(ctx, d, r, at(r.rect), zoom);
  }
  for (const n of nodes) {
    if (!n.waits || cards.has(n.key)) continue;
    fade(!lit || lit.has(n.key));
    const r = at(n.rect);
    mark(ctx, paint, 'waiting', middle(r), Math.max(10, Math.min(16, r.w * 0.24)));
  }
  ctx.globalAlpha = 1;
  const chosen = focus ? scene.node.get(focus) : undefined;
  if (chosen) {
    const r = inflate(at(chosen.rect), 3);
    box(ctx, r, Math.max(4, 14 * Math.min(1, zoom * 1.4)));
    ctx.lineWidth = 2;
    ctx.strokeStyle = paint.ring;
    ctx.stroke();
  }
  for (const s of said) label(ctx, paint, s.words, s.half);
}

/** Where a region's name is pressed: its head, and the gap over it. */
export const headAt = (cam: Camera, r: MapRegion, p: Point): boolean => {
  const top = toWindow(cam, { x: r.rect.x, y: r.rect.y - 24 });
  const wide = r.rect.w * cam.zoom;
  const tall = Math.max(18, 96 * cam.zoom);
  return p.x >= top.x && p.x < top.x + wide && p.y >= top.y && p.y < top.y + tall;
};
