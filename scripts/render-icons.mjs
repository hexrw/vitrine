#!/usr/bin/env node
// Makes web/public/favicon.svg, the app icons and the desktop app's icons, its menu bar item's too
// (desktop/src-tauri/icons) from the mark in web/src/lib/app.ts.
// Run from the repository root after changing MARK: node scripts/render-icons.mjs
// Needs Node 22.18 or newer (it reads app.ts as TypeScript) and Playwright's Chromium.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { faviconSvg, MARK } from '../web/src/lib/app.ts';

const PUBLIC = new URL('../web/public/', import.meta.url);
const DESKTOP = new URL('../desktop/src-tauri/icons/', import.meta.url);

// The app icon's blue, lighter at the top, and the exhibit lighter still; the V is white.
const gradient = (id, top, bottom) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
const FILL = `<defs>${gradient('g', '#3a9cff', '#0057c8')}${gradient('e', '#7cc0ff', '#3d9bff')}</defs>`;

// A macOS icon's rounded square is 824 of its 1024 px wide; the margin around it stays clear.
const DOCK = { margin: (32 * 100) / 824, side: (32 * 1024) / 824 };

/**
 * The mark at `size` px: on its rounded square (`any`), on that with a macOS icon's margin (`dock`),
 * or on a full square the platform masks.
 */
function icon(size, shape) {
  const back =
    shape !== 'full'
      ? `<path d="${MARK.tile}" fill="url(#g)"/>`
      : '<rect width="32" height="32" fill="url(#g)"/>';
  const box =
    shape === 'dock'
      ? `${-DOCK.margin} ${-DOCK.margin} ${DOCK.side} ${DOCK.side}`
      : MARK.viewBox;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${size}" height="${size}">${FILL}${back}<path d="${MARK.exhibit}" fill="url(#e)"/><path d="${MARK.v}" fill="#fff"/></svg>`;
}

// Maskable and Apple icons are full squares: the platform cuts the corners, and the V's
// body stays inside the maskable safe zone (a centred circle of 40% radius).
const PNGS = [
  ['icon-192.png', 192, 'any'],
  ['icon-512.png', 512, 'any'],
  ['icon-maskable-512.png', 512, 'full'],
  ['apple-touch-icon.png', 180, 'full'],
];

// The desktop app's: Tauri's names for the PNGs, and what a macOS .icns file holds, by the four
// letters it knows each size under.
const DESKTOP_PNGS = [
  ['32x32.png', 32],
  ['128x128.png', 128],
  ['128x128@2x.png', 256],
  ['icon.png', 512],
];
const ICNS = [
  ['ic11', 32],
  ['ic12', 64],
  ['ic07', 128],
  ['ic13', 256],
  ['ic08', 256],
  ['ic14', 512],
  ['ic09', 512],
  ['ic10', 1024],
];

/** The menu bar item's on a Mac: the mark in black with the V cut out, which macOS colours itself. */
const TRAY = ['tray.png', 36];
const tray = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 36 36" width="${size}" height="${size}"><path fill-rule="evenodd" d="${MARK.tile}${MARK.v}"/></svg>`;

/** An .icns file: each picture as its name, its length with this header, and the PNG itself. */
function icns(pictures) {
  const chunk = (name, body) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, 'latin1');
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  };
  return chunk('icns', Buffer.concat(pictures.map(([name, png]) => chunk(name, png))));
}

writeFileSync(new URL('favicon.svg', PUBLIC), `${faviconSvg(0)}\n`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const draw = async (size, shape, svg = icon(size, shape)) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0;background:transparent">${svg}</body>`,
    );
    return page.locator('svg').screenshot({ omitBackground: shape !== 'full' });
  };
  for (const [name, size, shape] of PNGS) {
    writeFileSync(new URL(name, PUBLIC), await draw(size, shape));
  }
  mkdirSync(DESKTOP, { recursive: true });
  const dock = new Map();
  for (const size of new Set([...DESKTOP_PNGS, ...ICNS].map(([, size]) => size))) {
    dock.set(size, await draw(size, 'dock'));
  }
  for (const [name, size] of DESKTOP_PNGS) writeFileSync(new URL(name, DESKTOP), dock.get(size));
  writeFileSync(new URL(TRAY[0], DESKTOP), await draw(TRAY[1], 'any', tray(TRAY[1])));
  writeFileSync(
    new URL('icon.icns', DESKTOP),
    icns(ICNS.map(([name, size]) => [name, dock.get(size)])),
  );
} finally {
  await browser.close();
}
console.log('favicon.svg and', PNGS.map(([name]) => name).join(', '), 'written to web/public');
const pngs = [...DESKTOP_PNGS.map(([name]) => name), TRAY[0]].join(', ');
console.log(`${pngs} and icon.icns written to desktop/src-tauri/icons`);
