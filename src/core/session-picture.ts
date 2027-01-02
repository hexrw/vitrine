// A session's mark as a picture (docs/icons.md, "As a picture"), for what cannot draw the page's
// own: a system notification. The same drawing in the same colour on the same tile, as a light page
// has it: its icon, else its project's, else Vitrine's own sign on the colour its id gives. Drawn
// here, without a browser, and kept in <data>/icons/drawn by what it shows, so each is made once.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// Its path alone: the file is read at the first picture. In the compiled binary it is inside it.
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm' with { type: 'file' };
import { eq } from 'drizzle-orm';
import { defaultColor, type IconColor } from '../shared/icons.ts';
import type { Db } from './db.ts';
import { getHosted } from './hosted.ts';
import { type IconData, type IconSource, iconsDir } from './icon-source.ts';
import { chosenIcon } from './icon-store.ts';
import * as t from './schema.ts';

export const PICTURE_SIZES = [64, 128, 256] as const;
export type PictureSize = (typeof PICTURE_SIZES)[number];

/** The light values of `--icon-<name>` in web/src/styles/app.css, which a test compares. */
export const INK: Readonly<Record<IconColor, string>> = {
  red: '#c81e1e',
  pink: '#be185d',
  magenta: '#a21caf',
  violet: '#7c3aed',
  indigo: '#4f46e5',
  blue: '#1d5ed8',
  cyan: '#0e7490',
  teal: '#0f766e',
  green: '#15803d',
  olive: '#4d7c0f',
  gold: '#a16207',
  brown: '#8b5e3c',
  slate: '#475569',
};
/** How much of its colour the tile takes (`--icon-tile`), its corners and the drawing's part of it. */
export const TILE = 0.14;
const CORNER = 0.28;
const PART = 0.62;

/** Vitrine's own sign, as in web/public/favicon.svg, in the middle of its square. */
const SIGN: IconData = {
  body: '<path d="M7 0H12.4L16 13.4L19.6 0H25L18 26H14Z" transform="translate(0 3)" fill="currentColor"/>',
  width: 32,
  height: 32,
};

export interface PictureLook {
  /** `set:name`; null for Vitrine's sign. */
  icon: string | null;
  color: IconColor;
}

/** What a session's picture shows, by its id or that of the hosted session; null for no session. */
export function pictureLook(db: Db, id: string): PictureLook | null {
  const hosted = getHosted(db, id);
  const sessionId = hosted?.claudeSessionId ?? id;
  const row = db
    .select({ icon: t.sessions.icon, project: t.projects.icon })
    .from(t.sessions)
    .leftJoin(t.projects, eq(t.projects.id, t.sessions.projectId))
    .where(eq(t.sessions.id, sessionId))
    .get();
  if (!row && !hosted) return null;
  const chosen = chosenIcon(row?.icon) ?? chosenIcon(row?.project);
  return chosen
    ? { icon: chosen.name, color: chosen.color as IconColor }
    : { icon: null, color: defaultColor(sessionId) };
}

/** The picture as an SVG: the tile, and the drawing in the middle of it. */
export function pictureSvg(color: IconColor, drawing: IconData | null, size: number): string {
  const { body, width, height } = drawing ?? SIGN;
  const part = size * PART;
  const at = (size - part) / 2;
  const ink = INK[color];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<rect width="${size}" height="${size}" rx="${size * CORNER}" fill="#ffffff"/>`,
    `<rect width="${size}" height="${size}" rx="${size * CORNER}" fill="${ink}" fill-opacity="${TILE}"/>`,
    `<svg x="${at}" y="${at}" width="${part}" height="${part}" viewBox="0 0 ${width} ${height}" color="${ink}">${body}</svg>`,
    '</svg>',
  ].join('');
}

/**
 * The file that holds a session's picture, made now when there is none; null for no session.
 * `waitMs`: how long its icon's set may take to come when it is not kept yet. Until it has, the
 * picture shows Vitrine's sign, and is not kept under the icon's name.
 */
export async function pictureFile(
  db: Db,
  icons: Pick<IconSource, 'icons'>,
  id: string,
  size: PictureSize,
  {
    dir = join(iconsDir(), 'drawn'),
    waitMs = 2000,
    draw = drawPng,
  }: { dir?: string; waitMs?: number; draw?: (svg: string) => Promise<Uint8Array> } = {},
): Promise<string | null> {
  const look = pictureLook(db, id);
  if (!look) return null;
  const fileOf = (icon: string | null) =>
    join(dir, `${icon?.replace(':', '--') ?? 'vitrine'}-${look.color}-${size}.png`);
  if (look.icon && existsSync(fileOf(look.icon))) return fileOf(look.icon);
  const found = look.icon && (await icons.icons([look.icon], waitMs)).icons.get(look.icon);
  const drawing = found || null;
  const file = fileOf(drawing && look.icon);
  if (existsSync(file)) return file;
  const png = await draw(pictureSvg(look.color, drawing, size));
  mkdirSync(dir, { recursive: true });
  // Written beside and moved into place: two asked at once write the same.
  const beside = `${file}.${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(beside, png);
  renameSync(beside, file);
  return file;
}

let ready: Promise<typeof import('@resvg/resvg-wasm')> | null = null;

/** Loaded at the first picture: a server that never shows one never reads it. */
function renderer(): Promise<typeof import('@resvg/resvg-wasm')> {
  ready ??= (async () => {
    const resvg = await import('@resvg/resvg-wasm');
    await resvg.initWasm(await Bun.file(resvgWasm).arrayBuffer());
    return resvg;
  })();
  // One that failed is tried again with the next picture.
  ready.catch(() => {
    ready = null;
  });
  return ready;
}

/** Draws an SVG. Nothing in it is fetched: the renderer has no way to. */
export async function drawPng(svg: string): Promise<Uint8Array> {
  const { Resvg } = await renderer();
  const resvg = new Resvg(svg);
  try {
    const image = resvg.render();
    try {
      return image.asPng();
    } finally {
      image.free();
    }
  } finally {
    resvg.free();
  }
}
