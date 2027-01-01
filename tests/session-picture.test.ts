// A session's mark as a picture (src/core/session-picture.ts): what it shows, that its colours are
// the page's, that it is made once, and that it is a picture of the size asked for.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import type { IconData } from '../src/core/icon-source.ts';
import { setSessionIcon } from '../src/core/icon-store.ts';
import * as t from '../src/core/schema.ts';
import {
  drawPng,
  INK,
  pictureFile,
  pictureLook,
  pictureSvg,
  TILE,
} from '../src/core/session-picture.ts';
import { ensureSession } from '../src/core/store.ts';
import { defaultColor, ICON_COLORS } from '../src/shared/icons.ts';

const dir = mkdtempSync(join(tmpdir(), 'vpic-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});
ensureSession(db, 'plain', { cwd: '/Users/me/shop' });
ensureSession(db, 'marked', { cwd: '/Users/me/shop' });
setSessionIcon(db, 'marked', { name: 'lucide:bug', color: 'teal' }, 'agent');

const BUG: IconData = {
  body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M4 4L20 20M20 4L4 20"/>',
  width: 24,
  height: 24,
};
const icons = (drawing: IconData | null) => ({
  icons: async (names: readonly string[]) => ({
    icons: new Map(names.map((name) => [name, drawing])),
    pending: [],
  }),
});

test('the colours are those of a light page', () => {
  const css = readFileSync(join(import.meta.dir, '../web/src/styles/app.css'), 'utf8');
  for (const color of ICON_COLORS) {
    expect(new RegExp(`--icon-${color}: (#[0-9a-f]{6});`).exec(css)?.[1]).toBe(INK[color]);
  }
  expect(/--icon-tile: (\d+)%;/.exec(css)?.[1]).toBe(String(Math.round(TILE * 100)));
});

test('the session’s own icon; with none, Vitrine’s sign on the colour its id gives', () => {
  expect(pictureLook(db, 'marked')).toEqual({ icon: 'lucide:bug', color: 'teal' });
  expect(pictureLook(db, 'plain')).toEqual({ icon: null, color: defaultColor('plain') });
  expect(pictureLook(db, 'nobody')).toBeNull();
});

test('with none of its own, its project’s, as on its card', () => {
  db.insert(t.projects).values({ id: 'p1', name: 'shop', createdAt: 1, updatedAt: 1 }).run();
  db.update(t.sessions).set({ projectId: 'p1' }).run();
  const icon = JSON.stringify({ owner: { name: 'lucide:cart', color: 'red' } });
  db.update(t.projects).set({ icon }).where(eq(t.projects.id, 'p1')).run();
  expect(pictureLook(db, 'plain')).toEqual({ icon: 'lucide:cart', color: 'red' });
  expect(pictureLook(db, 'marked')?.icon).toBe('lucide:bug');
});

test('is drawn once for each icon, colour and size, and again while its icon is on its way', async () => {
  const drawn: string[] = [];
  const draw = async (svg: string) => {
    drawn.push(svg);
    return new Uint8Array([1]);
  };
  const into = join(dir, 'drawn');
  const file = (drawing: IconData | null, size: 64 | 256 = 64) =>
    pictureFile(db, icons(drawing), 'marked', size, { dir: into, draw });
  expect(await file(null)).toBe(join(into, 'vitrine-teal-64.png'));
  expect(await file(BUG)).toBe(join(into, 'lucide--bug-teal-64.png'));
  expect(await file(BUG)).toBe(join(into, 'lucide--bug-teal-64.png'));
  expect(await file(BUG, 256)).toBe(join(into, 'lucide--bug-teal-256.png'));
  expect(drawn).toHaveLength(3);
  expect(drawn[1]).toContain(BUG.body);
  expect(readdirSync(into)).toHaveLength(3);
  expect(await pictureFile(db, icons(BUG), 'nobody', 64, { dir: into, draw })).toBeNull();
});

test('is a PNG of its size, with the ink in it', async () => {
  for (const drawing of [BUG, null]) {
    const png = Buffer.from(await drawPng(pictureSvg('teal', drawing, 128)));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
    expect(png.length).toBeGreaterThan(300);
  }
});
