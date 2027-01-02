// What the map's canvas shows, drawn from nothing each time something moved: the regions with their
// names, the lines, a tile for every session that is no card in the page, and last what waits for
// the person. Names and marks keep their size at every zoom. Nothing here measures the page. What a
// line joins and which are drawn is lib/map/lines.ts; the colours are map-paint.ts.
import { NODE_W, type Rect, regionRect } from '@shared/map-layout';
import type { Held, Landing } from '@/lib/map/arrange';
import type { Camera } from '@/lib/map/camera';
import { rectInWindow, seenOf, toWindow } from '@/lib/map/camera';
import { HEAD_SIGN, HEAD_WAITS, headOf } from '@/lib/map/head';
import { textStep } from '@/lib/map/levels';
import type { Bundle, MapLine, Relation } from '@/lib/map/lines';
import type { MapNode, MapRegion, Scene } from '@/lib/map/scene';
import { barsOf, type Shown } from '@/lib/map/still';
import {
  edgeToward,
  headHeight,
  inflate,
  nameMiddle,
  STRIP,
  seen,
  stripOf,
  touches,
  underHead,
} from '@/lib/map/view';
import type { Shape } from '@/lib/state-shape';
import { shortAgo } from '@/lib/terminal-list';
import type { Point, Size } from '@/lib/zoom';
import { markImage } from './map-icon';
import type { Paint } from './map-paint';

export interface Drawing {
  scene: Scene;
  paint: Paint;
  /** Those that are cards in the page: no tile for them. */
  cards: ReadonlySet<string>;
  /** Cards stand over this canvas: the lines are on one over them (drawOver). */
  over: boolean;
  /** Single lines, or while far those between two regions as one. */
  lines: readonly MapLine[];
  bundles: readonly Bundle[];
  /** What a line of the chosen session says; null: lines carry no words. */
  words: ((line: MapLine) => string) | null;
  /** The chosen session: a ring round it. */
  focus: string | null;
  /** Those chosen for one message to all of them: a tick, as on their cards. */
  picked: ReadonlySet<string>;
  /** Those not dimmed while something is chosen or searched; null: none is dimmed. */
  lit: ReadonlySet<string> | null;
  /** The word for a team that is held. */
  paused: string;
  /** And for who leads a team. */
  lead: string;
  /** A card says how long ago something was done in it. */
  now: number;
  /** Cards have the margin and the room they have from near. */
  near: boolean;
  /** Where each region's name stands in the window, written as it is drawn: a hand takes it there. */
  names: Map<string, Rect>;
  /** What a hand puts elsewhere at the moment. */
  carried: Carried | null;
  /** All screens show: what a session's tile shows of its own. Null: the map as it is. */
  screens: ((node: MapNode) => Shown | null) | null;
}

export interface Carried {
  held: Held;
  landing: Landing;
  /** Where on the map it stood, and where it is now, under the hand. */
  from: Rect;
  at: Rect;
  /** Why it does not land there, or what landing there asks. */
  words: string | null;
}

const DIM = 0.35;
const NAME_PX = 13;
/** At 100%, where the cards' own titles are 14 px. */
const NAME_NEAR_PX = 17;
/** At rest the lines between regions are pale: pointing at a session brings its own out. */
const PALE = { waits: 0.8, rest: 0.4 };
/** A region narrower than this on the screen has no name. */
const NAMED_FROM = 56;
/** A tile narrower than this is its mark alone. */
const TILE_FROM = 24;
const DASHED: ReadonlySet<Relation> = new Set(['files']);
const DOTTED: ReadonlySet<Relation> = new Set(['branch']);

type Ctx = CanvasRenderingContext2D;
type Said = { words: string; half: Point };

const box = (ctx: Ctx, r: Rect, radius: number) => {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
};
const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** How round a region and a card are at this zoom. */
const corner = (zoom: number): number => Math.max(4, Math.min(16, 32 * zoom));
/** And a tile, no rounder than a card is. */
const tileCorner = (wide: number): number => Math.max(2, Math.min(10, wide * 0.08));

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
    case 'blocked': {
      // A stop sign: an octagon with a bar across it.
      const [far, near] = [r * 1.2, r * 0.5];
      const corners = [
        [near, far],
        [far, near],
        [far, -near],
        [near, -far],
        [-near, -far],
        [-far, -near],
        [-far, near],
        [-near, far],
      ] as const;
      for (const [x, y] of corners) ctx.lineTo(at.x + x, at.y + y);
      ctx.closePath();
      ctx.fillStyle = paint.waiting;
      ctx.fill();
      ctx.beginPath();
      ctx.lineWidth = Math.max(1, size * 0.2);
      ctx.moveTo(at.x - r * 0.65, at.y);
      ctx.lineTo(at.x + r * 0.65, at.y);
      ctx.strokeStyle = paint.card;
      ctx.stroke();
      return;
    }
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
      // On whole pixels: of two beside each other one was thick and one thin.
      ctx.lineWidth = Math.max(1, Math.round(ctx.lineWidth));
      ctx.moveTo(at.x - r, Math.round(at.y));
      ctx.lineTo(at.x + r, Math.round(at.y));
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

/** A region's ground and its edge; a team's is in the team's colour: it is more than a place. */
function ground(
  ctx: Ctx,
  { paint }: Drawing,
  r: MapRegion,
  at: Rect,
  zoom: number,
  strong: boolean,
): void {
  box(ctx, at, corner(zoom));
  ctx.fillStyle = paint.region;
  ctx.fill();
  const team = r.kind === 'team';
  ctx.globalAlpha = (team ? 0.55 : 1) * (strong ? 1 : DIM);
  ctx.lineWidth = team ? 1.5 : 1;
  ctx.strokeStyle = (team && paint.icon[r.color]) || paint.edge;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A tile's place in the window, under its region's head; `by`: with its region in a hand. */
function tileAt(cam: Camera, scene: Scene, n: MapNode, by: Point = { x: 0, y: 0 }): Rect {
  const at = rectInWindow(cam, moved(n.rect, by));
  const region = scene.region.get(n.region);
  return region
    ? underHead(at, rectInWindow(cam, moved(region.rect, by)), cam.zoom, region.head)
    : at;
}

/** Two people, the sign of a team, as its heading in the list has it; from `x`, HEAD_SIGN wide. */
function people(ctx: Ctx, x: number, y: number): void {
  const top = y - HEAD_SIGN / 2;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x + 5, top + 4, 2.4, 0, Math.PI * 2);
  ctx.moveTo(x + 0.9, top + 12.6);
  ctx.arc(x + 5, top + 12.6, 4.1, Math.PI, 0);
  ctx.moveTo(x + 9.6, top + 1.7);
  ctx.arc(x + 9.2, top + 4, 2.4, -1.4, 1.4);
  ctx.moveTo(x + 10.8, top + 9);
  ctx.arc(x + 9, top + 12.6, 4.1, -1.1, 0);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** A region's name over its cells, and how many of its sessions wait. */
function head(
  ctx: Ctx,
  { paint, paused, names }: Drawing,
  r: MapRegion,
  at: Rect,
  zoom: number,
  width: number,
  strip: Rect | null = null,
): void {
  // Both stay in sight while a part of the region is, as its edges leave the window.
  const [left, right] = [Math.max(at.x, 0), Math.min(at.x + at.w, width)];
  if (right - left < NAMED_FROM) return;
  const room = strip ? strip.h : headHeight(at, zoom, r.head);
  const top = strip ? strip.y : at.y;
  // Over a grid of tiles as large as they can be it keeps its size.
  const large = strip || r.head !== undefined ? 0 : NAME_NEAR_PX * zoom;
  const size = Math.round(Math.max(10, Math.min(NAME_PX, room * 0.95), large));
  const y = top + nameMiddle(room);
  const fonts = {
    name: `${r.kind === 'team' ? 600 : 500} ${size}px ${paint.font}`,
    facts: `400 12px ${paint.font}`,
    waits: `600 ${size}px ${paint.font}`,
  };
  const { dot, name, facts, waits } = headOf(
    r,
    { left, right, zoom, paused },
    {
      wide: (text, as) => {
        ctx.font = fonts[as];
        return ctx.measureText(text).width;
      },
      cut: (text, width) => {
        ctx.font = fonts.name;
        return cut(ctx, text, width);
      },
    },
  );
  // A line that passes under the words is not read as a part of them. Never over the region's edge
  // or the tiles under its head.
  const tall = Math.min(size * 1.4, room - 2);
  const clear = (from: number, to: number) => {
    const before = ctx.globalAlpha;
    ctx.globalAlpha = 1;
    ctx.fillStyle = paint.region;
    ctx.fillRect(from - 2, y - tall / 2, to - from + 4, tall);
    ctx.globalAlpha = before;
  };
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if (waits) {
    clear(waits.mark - 6, waits.end);
    ctx.font = fonts.waits;
    ctx.fillStyle = paint.waitingInk;
    ctx.fillText(waits.text, waits.x, y);
    mark(ctx, paint, 'waiting', { x: waits.mark, y }, HEAD_WAITS);
  }
  const start = dot?.x ?? name.x;
  if (dot || name.text) {
    clear(start, facts ? facts.end : name.end);
    // By the strip it is not taken: most of the region is out of sight then.
    if (!strip) {
      const wide = name.end + 8 - start;
      names.set(r.key, { x: start - 4, y: top, w: wide, h: Math.max(14, room) });
    }
  }
  ctx.font = fonts.name;
  ctx.fillStyle = paint.ink;
  ctx.fillText(name.text, name.x, y);
  if (dot) {
    // Its colour, as the list's heading has its icon.
    const wide = dot.end - dot.x;
    const colour = paint.icon[r.color] ?? paint.soft;
    if (wide === HEAD_SIGN) {
      ctx.strokeStyle = colour;
      people(ctx, dot.x, y);
    } else {
      ctx.beginPath();
      ctx.roundRect(dot.x, y - wide / 2, wide, wide, r.kind === 'computer' ? 1 : 3);
      ctx.fillStyle = colour;
      ctx.fill();
    }
  }
  if (!facts) return;
  ctx.font = fonts.facts;
  ctx.fillStyle = paint.soft;
  // On the name's own line: the middles of two sizes of letters are not level.
  ctx.fillText(facts.text, facts.x, y + (size - 12) * 0.35);
}

/** In a tile's upper corner; of one that is its mark alone, round that mark. */
function tick(ctx: Ctx, paint: Paint, at: Rect): void {
  ctx.beginPath();
  if (at.w < TILE_FROM) {
    const { x, y } = middle(at);
    ctx.arc(x, y, Math.max(5, at.w * 0.3), 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = paint.ring;
    ctx.stroke();
    return;
  }
  const r = Math.max(5, Math.min(8, at.w * 0.09));
  disc(ctx, paint, { x: at.x + r + 3, y: at.y + r + 3 }, r);
}

/** The tick of a chosen one, white on the colour of what is chosen. */
function disc(ctx: Ctx, paint: Paint, c: Point, r: number): void {
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fillStyle = paint.ring;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(c.x - r * 0.45, c.y + r * 0.02);
  ctx.lineTo(c.x - r * 0.1, c.y + r * 0.38);
  ctx.lineTo(c.x + r * 0.48, c.y - r * 0.34);
  ctx.lineWidth = Math.max(1.25, r * 0.24);
  ctx.strokeStyle = paint.region;
  ctx.stroke();
}

function tile(ctx: Ctx, { paint, picked }: Drawing, n: MapNode, at: Rect): void {
  const among = picked.has(n.key);
  if (at.w < TILE_FROM) {
    if (among) tick(ctx, paint, at);
    return;
  }
  const before = ctx.globalAlpha;
  if (n.faint && !among) ctx.globalAlpha = before * 0.5;
  box(ctx, at, tileCorner(at.w));
  ctx.fillStyle = among ? paint.picked : (paint.tile[n.color] ?? paint.card);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = n.waits ? paint.waitingEdge : n.blocked ? paint.ink : paint.cardEdge;
  ctx.stroke();
  if (n.long) {
    // Inside the edge, as on its card: what says that it is blocked stays in sight.
    box(ctx, inflate(at, -1.25), Math.max(2, at.w * 0.08 - 1.25));
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = paint.gold;
    ctx.stroke();
  }
  ctx.globalAlpha = before;
  if (among) tick(ctx, paint, at);
}

/** So strong are the lines of a tile's picture, by who wrote them. */
const SAID = { you: 0.65, claude: 0.42, did: 0.2 } as const;
/** From one line of the picture to the next, and how high each is. */
const BAR_STEP = 5;
const BAR = 2.5;

/**
 * A tile where all screens show and none is large enough to be read: its mark, title and state, and
 * its screen as lines, where the words of a larger one stand.
 */
function screenTile(ctx: Ctx, d: Drawing, n: MapNode, at: Rect, still: Shown | null): void {
  const { paint } = d;
  const among = d.picked.has(n.key);
  const strong = ctx.globalAlpha;
  const k = Math.max(0.7, Math.min(1.2, at.w / 180));
  box(ctx, at, 8 * k);
  ctx.fillStyle = among ? paint.picked : (paint.tint[n.color] ?? paint.card);
  ctx.fill();
  ctx.lineWidth = n.waits ? 2 : 1;
  ctx.strokeStyle = n.waits ? paint.waiting : n.blocked ? paint.ink : paint.cardEdge;
  ctx.stroke();
  if (n.long) {
    box(ctx, inflate(at, -2), 7 * k);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = paint.gold;
    ctx.stroke();
  }
  const pad = 7 * k;
  const [left, right, line] = [at.x + pad, at.x + at.w - pad, at.y + pad + 7 * k];
  badge(ctx, d, n, { x: left + 7 * k, y: line }, 0.8 * k);
  ctx.globalAlpha = strong;
  const size = (n.waits ? 10 : 8) * k;
  mark(ctx, paint, n.shape, { x: right - size / 2, y: line }, size);
  ctx.font = `500 ${Math.round(11 * k * 2) / 2}px ${paint.font}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = n.faint && !among ? paint.soft : paint.ink;
  const from = left + 18 * k;
  ctx.fillText(cut(ctx, n.title, right - size - 5 * k - from), from, line + 0.5);
  if (!still) return;
  const top = line + 13 * k;
  const wide = right - left;
  const [step, high] = [BAR_STEP * k, BAR * k];
  const fade = strong * (n.faint ? 0.6 : 1);
  for (const bar of barsOf(still, Math.floor((at.y + at.h - pad - top) / step))) {
    ctx.globalAlpha = fade * SAID[bar.by];
    ctx.fillStyle = bar.by === 'you' ? (paint.icon[n.color] ?? paint.ink) : paint.ink;
    const x = left + bar.from * wide;
    ctx.fillRect(x, top + bar.row * step, Math.max(2, (bar.to - bar.from) * wide), high);
  }
  ctx.globalAlpha = strong;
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
  /** So far outside the two it ends; negative: inside, so that one between neighbours shows. */
  gap = 1,
): { half: Point } {
  const a = edgeToward(from, middle(to), gap);
  const b = edgeToward(to, middle(from), gap);
  const { by, half } = bend(a, b);
  ctx.strokeStyle = paint.line;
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

/** So many px high is the ground that words have of their own. */
const LABEL = 20;

/** Such words as they are drawn, and the ground under them. */
function labelAt(ctx: Ctx, paint: Paint, words: string, at: Point): { text: string; on: Rect } {
  ctx.font = `500 12px ${paint.font}`;
  const text = cut(ctx, words, 240);
  const wide = ctx.measureText(text).width + 12;
  return { text, on: { x: at.x - wide / 2, y: at.y - LABEL / 2, w: wide, h: LABEL } };
}

/** Words on a small ground of their own: on a line, or a number on several. */
function label(ctx: Ctx, paint: Paint, words: string, at: Point): void {
  const { text, on } = labelAt(ctx, paint, words, at);
  box(ctx, on, 6);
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

/** The lines, and where their words go: those are drawn last. */
function lines(ctx: Ctx, cam: Camera, d: Drawing): Said[] {
  const { scene, paint } = d;
  const along = carriedRegion(d);
  /** Those of a region that is carried go where it is. */
  const at = (n: MapNode | MapRegion) => {
    const goes = along && ('region' in n ? n.region : n.key) === along.key;
    const by = goes ? along.by : undefined;
    if ('region' in n) return tileAt(cam, scene, n, by);
    return rectInWindow(cam, by ? moved(n.rect, by) : n.rect);
  };
  const said: Said[] = [];
  for (const line of d.lines) {
    const [from, to] = [scene.node.get(line.from), scene.node.get(line.to)];
    if (!from || !to) continue;
    const { half } = curve(ctx, paint, line.kind, at(from), at(to), d.words ? 2 : 1.5);
    if (d.words && said.length < 12) said.push({ words: d.words(line), half });
  }
  for (const b of d.bundles) {
    const ends = b.only ?? b;
    const place = b.only ? scene.node : scene.region;
    const [from, to] = [place.get(ends.from), place.get(ends.to)];
    if (!from || !to) continue;
    const wide = Math.min(3, 1 + b.count * 0.5);
    ctx.globalAlpha = b.waits ? PALE.waits : PALE.rest;
    const { half } = curve(ctx, paint, b.kind, at(from), at(to), wide, b.only ? 1 : -2);
    ctx.globalAlpha = 1;
    if (b.count > 1) said.push({ words: String(b.count), half });
  }
  return said;
}

/** Those not dimmed. While something is carried none is: one looks for a place among all of them. */
const litNow = (d: Drawing): Drawing['lit'] => (d.carried ? null : d.lit);

/** The regions of those not dimmed; null: none is. */
const litRegions = (d: Drawing): ReadonlySet<string | undefined> | null => {
  const lit = litNow(d);
  return lit && new Set([...lit].map((key) => d.scene.node.get(key)?.region));
};

const moved = (r: Rect, by: Point): Rect => ({ ...r, x: r.x + by.x, y: r.y + by.y });

/** The region a hand carries, and how far from its place it is drawn: under the hand. */
function carriedRegion({ carried: c }: Drawing): { key: string; at: Rect; by: Point } | null {
  if (c?.held.what !== 'region') return null;
  return { key: c.held.key, at: c.at, by: { x: c.at.x - c.from.x, y: c.at.y - c.from.y } };
}

/** The regions as they stand; that of a session one carries with every row it may be put in. */
function regionsNow({ scene, carried: c }: Drawing): readonly MapRegion[] {
  const own = c?.held.what === 'node' ? scene.node.get(c.held.key)?.region : undefined;
  const place = own && scene.places.regions.find((r) => r.key === own);
  if (!place) return scene.regions;
  return scene.regions.map((r) => (r.key === own ? { ...r, rect: regionRect(place) } : r));
}

/** The regions whose head is above the window, each with the strip that holds its name. */
export const strips = (scene: Scene, cam: Camera, width: number): [MapRegion, Rect][] =>
  scene.regions.flatMap((r) => {
    const strip = stripOf(rectInWindow(cam, r.rect), cam.zoom, width, r.head);
    return strip ? [[r, strip] as [MapRegion, Rect]] : [];
  });

/** An outline where something would land, or is in the way; the place a session goes to is washed. */
function outline(
  ctx: Ctx,
  at: Rect,
  zoom: number,
  colour: string,
  { dashed = false, wash = false } = {},
): void {
  box(ctx, inflate(at, -1), corner(zoom));
  if (wash) {
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.1;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.setLineDash(dashed ? [6, 5] : []);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** What is in a hand floats: its ground, with the shadow the app's floating things cast. */
function lifted(ctx: Ctx, paint: Paint, at: Rect, radius: number, ground: string): void {
  ctx.save();
  // A canvas casts its shadow in its own px, whatever the page's density.
  const dense = ctx.getTransform().a;
  ctx.shadowColor = paint.shadow;
  ctx.shadowBlur = 10 * dense;
  ctx.shadowOffsetY = 3 * dense;
  box(ctx, at, radius);
  ctx.fillStyle = ground;
  ctx.fill();
  ctx.restore();
}

/** A title over two lines at most, parted between its words. */
function twoLines(ctx: Ctx, text: string, width: number): string[] {
  const words = text.split(' ');
  let many = 1;
  while (
    many < words.length &&
    ctx.measureText(words.slice(0, many + 1).join(' ')).width <= width
  ) {
    many += 1;
  }
  return [words.slice(0, many), words.slice(many)]
    .filter((line) => line.length > 0)
    .map((line) => cut(ctx, line.join(' '), width));
}

/** What stands for a session on its card: the tick of a chosen one, its own icon, or its letter. */
function badge(ctx: Ctx, { paint, picked }: Drawing, n: MapNode, c: Point, k: number): void {
  if (picked.has(n.key)) {
    disc(ctx, paint, c, 9 * k);
    return;
  }
  const colour = paint.icon[n.color] ?? paint.soft;
  const { own, image } = markImage(n.mark, colour);
  if (!own) {
    box(ctx, { x: c.x - 8.5 * k, y: c.y - 8.5 * k, w: 17 * k, h: 17 * k }, 4.5 * k);
    ctx.lineWidth = k;
    ctx.strokeStyle = colour;
    ctx.globalAlpha = 0.4;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (!image) return;
  // As app.css has it: an icon fills its place, a letter 62 % of its ring.
  const most = Math.max(image.naturalWidth, image.naturalHeight);
  const by = ((own ? 18 : 18 * 0.62) * k) / most;
  const [w, h] = [image.naturalWidth * by, image.naturalHeight * by];
  ctx.drawImage(image, c.x - w / 2, c.y - h / 2, w, h);
}

/**
 * A session's card (map-card.tsx) as far as a canvas has it: its colour, mark, title, state and age,
 * each where the card has it, so that a region does not turn into another thing as a hand lifts it.
 */
function cardPicture(ctx: Ctx, d: Drawing, n: MapNode, at: Rect, zoom: number): void {
  const { paint, lead } = d;
  // The card is laid out at a text step, and drawn so much larger than that.
  const step = textStep(zoom);
  const k = zoom / step;
  const wide = NODE_W * step;
  const pad = (d.near ? 12 : 8) * k;
  const roomy = wide >= 200;
  box(ctx, at, 10 * k);
  ctx.fillStyle = d.picked.has(n.key) ? paint.picked : (paint.tint[n.color] ?? paint.card);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = n.waits ? paint.waitingEdge : paint.cardEdge;
  ctx.stroke();
  const [left, right, top] = [at.x + pad, at.x + at.w - pad, at.y + pad + 9 * k];
  ctx.textBaseline = 'middle';
  badge(ctx, d, n, { x: left + 9 * k, y: top }, k);
  const font = (weight: number, px: number) => `${weight} ${px * k}px ${paint.font}`;
  const age = wide >= 140 ? shortAgo(n.at, d.now) : '';
  ctx.font = font(400, 12);
  ctx.textAlign = 'right';
  ctx.fillStyle = paint.soft;
  ctx.fillText(age, right, top);
  let end = right - (age ? ctx.measureText(age).width + 4 * k : 0);
  mark(ctx, paint, n.shape, { x: end - 5 * k, y: top }, 8 * k);
  if (roomy && n.lead) {
    ctx.fillText(lead, end - 14 * k, top);
    end -= ctx.measureText(lead).width + 4 * k;
  }
  // With room the title stands beside its mark, else under it.
  const [x, y, line] = roomy ? [left + 24 * k, top, 18 * k] : [left, top + 21 * k, 16 * k];
  const room = (roomy ? end - 16 * k : right) - x;
  const px = roomy ? 13 : 12;
  const ink = n.faint ? paint.soft : paint.ink;
  ctx.font = font(500, px);
  ctx.textAlign = 'left';
  const ticket = n.session?.tickets?.[0];
  const title = [ticket, n.title].filter(Boolean).join(' ');
  for (const [i, words] of twoLines(ctx, title, room).entries()) {
    const quiet = i === 0 && ticket && words.startsWith(ticket) ? ticket : '';
    ctx.font = font(400, px);
    ctx.fillStyle = paint.soft;
    ctx.fillText(quiet, x, y);
    const after = quiet ? ctx.measureText(quiet).width : 0;
    ctx.font = font(500, px);
    ctx.fillStyle = ink;
    ctx.fillText(words.slice(quiet.length), x + after, y + i * line);
  }
}

/** A region under the hand, with its name and its sessions: tiles from far, else as their cards. */
function picture(
  ctx: Ctx,
  cam: Camera,
  size: Size,
  d: Drawing,
  { key, at, by }: { key: string; at: Rect; by: Point },
): void {
  const { scene, paint } = d;
  const region = scene.region.get(key);
  if (!region) return;
  const frame = rectInWindow(cam, at);
  lifted(ctx, paint, frame, corner(cam.zoom), paint.region);
  ground(ctx, d, region, frame, cam.zoom, true);
  for (const n of scene.nodes) {
    if (n.region !== key) continue;
    const r = tileAt(cam, scene, n, by);
    if (r.x > size.width || r.y > size.height || r.x + r.w < 0 || r.y + r.h < 0) continue;
    if (d.over) cardPicture(ctx, d, n, r, cam.zoom);
    else {
      tile(ctx, d, n, r);
      mark(ctx, paint, n.shape, middle(r), Math.max(4, Math.min(14, r.w * 0.2)));
    }
  }
  head(ctx, d, region, frame, cam.zoom, size.width);
}

/** What a hand carries: where it would land, and the thing itself where it is no card of the page. */
function carry(ctx: Ctx, cam: Camera, size: Size, d: Drawing, c: Carried): void {
  const { scene, paint } = d;
  const { landing, held } = c;
  const on = (r: Rect) => rectInWindow(cam, r);
  const own = on(c.at);
  const region = carriedRegion(d);
  if (region) {
    const taken = !landing.can && landing.why === 'taken';
    // Of those in the way their edge alone, and under it: what is wrong is the one in the hand.
    if (taken) {
      for (const r of landing.others) {
        outline(ctx, on(r), cam.zoom, paint.failed, { dashed: true });
      }
    }
    picture(ctx, cam, size, d, region);
    // It follows the hand, and the frame the grid: a few px apart at most, so the frame is on top.
    const there = 'at' in landing ? landing.at : c.from;
    outline(ctx, on(there), cam.zoom, taken ? paint.failed : paint.ring);
  } else {
    const card = d.cards.has(held.key);
    ctx.save();
    if (card) {
      // The card itself lies under this canvas: it stands over the place, not under its frame.
      ctx.beginPath();
      ctx.rect(0, 0, size.width, size.height);
      ctx.roundRect(own.x, own.y, own.w, own.h, Math.min(12, own.h / 2));
      ctx.clip('evenodd');
    }
    if ('at' in landing) {
      const barred = !landing.can && landing.why === 'other';
      outline(ctx, on(landing.at), cam.zoom, barred ? paint.quiet : paint.ring, {
        dashed: barred,
        wash: true,
      });
    }
    // The two change places: that is where the other one goes.
    if (landing.can && landing.swaps && scene.node.has(landing.swaps)) {
      outline(ctx, on(c.from), cam.zoom, paint.quiet, { dashed: true });
    }
    ctx.restore();
    const node = scene.node.get(held.key);
    if (node && !card) {
      lifted(ctx, paint, own, tileCorner(own.w), paint.card);
      tile(ctx, d, node, own);
      mark(ctx, paint, node.shape, middle(own), Math.max(6, Math.min(14, own.w * 0.2)));
    }
  }
  if (c.words) handWords(ctx, size, d, own, c.words, strips(scene, cam, size.width).length > 0);
}

/**
 * The words over what is carried, where one sees it, and always in the window; under it where they
 * would lie on the name of a region, which they may well speak of.
 */
function handWords(
  ctx: Ctx,
  size: Size,
  { paint, names }: Drawing,
  own: Rect,
  words: string,
  stripped: boolean,
): void {
  const [left, right] = [Math.max(0, own.x), Math.min(size.width, own.x + own.w)];
  const x = Math.max(100, Math.min(size.width - 100, (left + right) / 2));
  const least = (stripped ? STRIP : 0) + 14;
  const held = (y: number) => ({ x, y: Math.max(least, Math.min(size.height - 14, y)) });
  const [over, below] = [held(own.y - 14), held(own.y + own.h + 14)];
  const hides = (at: Point) => {
    const { on } = labelAt(ctx, paint, words, at);
    return [...names.values()].some((name) => touches(name, on));
  };
  label(ctx, paint, words, hides(over) && !hides(below) ? below : over);
}

/**
 * On a canvas of its own over the cards: the lines of the session one points at or chose, and at
 * the window's top the names of the regions whose head is above it.
 */
export function drawOver(ctx: Ctx, cam: Camera, size: Size, density: number, d: Drawing): void {
  ctx.setTransform(density, 0, 0, density, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  if (d.carried) carry(ctx, cam, size, d, d.carried);
  // Its lines would still end where it stood.
  const said = d.over && !d.carried ? lines(ctx, cam, d) : [];
  const lit = litRegions(d);
  for (const [r, strip] of strips(d.scene, cam, size.width)) {
    ctx.fillStyle = d.paint.region;
    ctx.fillRect(strip.x, strip.y, strip.w, strip.h);
    ctx.fillStyle = d.paint.edge;
    ctx.fillRect(strip.x, strip.y + strip.h - 1, strip.w, 1);
    ctx.globalAlpha = !lit || lit.has(r.key) ? 1 : DIM;
    head(ctx, d, r, rectInWindow(cam, r.rect), cam.zoom, size.width, strip);
    ctx.globalAlpha = 1;
  }
  for (const s of said) label(ctx, d.paint, s.words, s.half);
}

export function drawMap(ctx: Ctx, cam: Camera, size: Size, density: number, d: Drawing): void {
  const { scene, paint, cards, focus } = d;
  const lit = litNow(d);
  const inHand = d.carried?.held.what === 'node' ? d.carried.held.key : null;
  // A region in the hand is drawn there (picture); at its place it is but a shade.
  const away = carriedRegion(d)?.key;
  d.names.clear();
  const { zoom } = cam;
  ctx.setTransform(density, 0, 0, density, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  const part = seenOf(cam, size);
  const at = (r: Rect) => rectInWindow(cam, r);
  const on = (n: MapNode) => tileAt(cam, scene, n);
  const regions = seen(regionsNow(d), inflate(part, 48));
  const nodes = seen(scene.nodes, part);
  const litIn = litRegions(d);
  const fade = (on: boolean) => {
    ctx.globalAlpha = on ? 1 : DIM;
  };

  const strong = (r: MapRegion) => r.key !== away && (!litIn || litIn.has(r.key));
  const bright = (n: MapNode) => n.region !== away && (!lit || lit.has(n.key));

  for (const r of regions) ground(ctx, d, r, at(r.rect), zoom, strong(r));
  const tiles = nodes.filter((n) => !cards.has(n.key) && n.key !== inHand);
  for (const n of tiles) {
    fade(bright(n));
    if (d.screens) screenTile(ctx, d, n, on(n), d.screens(n));
    else tile(ctx, d, n, on(n));
  }
  ctx.globalAlpha = 1;
  // Over the tiles: one that went under a tile came out again as if that session had it. Under the
  // marks and the names. Those of a session in the hand would still end where it stood.
  const said = d.over || inHand ? [] : lines(ctx, cam, d);
  // A tile that shows its screen has its mark beside its title.
  const marked = d.screens ? [] : tiles;
  for (const n of marked) {
    if (n.waits) continue;
    fade(bright(n));
    const r = on(n);
    mark(ctx, paint, n.shape, middle(r), Math.max(4, Math.min(12, r.w * 0.2)));
  }
  for (const r of regions) {
    fade(strong(r));
    head(ctx, d, r, at(r.rect), zoom, size.width);
  }
  // What waits is last, over everything.
  for (const n of marked) {
    if (!n.waits) continue;
    fade(bright(n));
    const r = on(n);
    mark(ctx, paint, 'waiting', middle(r), Math.max(10, Math.min(16, r.w * 0.24)));
  }
  ctx.globalAlpha = 1;
  // A card wears its own ring.
  const chosen = focus && focus !== inHand && !cards.has(focus) ? scene.node.get(focus) : undefined;
  if (chosen) {
    const r = inflate(on(chosen), 3);
    box(ctx, r, Math.max(4, 14 * Math.min(1, zoom * 1.4)));
    ctx.lineWidth = 2;
    // Blue says chosen while several are: the one in focus is ringed in ink then.
    ctx.strokeStyle = d.picked.size > 0 ? paint.ink : paint.ring;
    ctx.stroke();
  }
  for (const s of said) label(ctx, paint, s.words, s.half);
}

/** Where a region's name is pressed: its head. */
export const headAt = (cam: Camera, r: MapRegion, p: Point): boolean => {
  const top = toWindow(cam, r.rect);
  const wide = r.rect.w * cam.zoom;
  const tall = Math.max(14, headHeight(rectInWindow(cam, r.rect), cam.zoom, r.head));
  return p.x >= top.x && p.x < top.x + wide && p.y >= top.y && p.y < top.y + tall;
};
