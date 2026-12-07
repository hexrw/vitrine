#!/usr/bin/env node
// Makes web/public/favicon.svg and the app icons from the mark in web/src/lib/app.ts.
// Run from the repository root after changing MARK: node scripts/render-icons.mjs
// Needs Node 22.18 or newer (it reads app.ts as TypeScript) and Playwright's Chromium.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { faviconSvg, MARK } from '../web/src/lib/app.ts';

const PUBLIC = new URL('../web/public/', import.meta.url);

// The app icon's blue, lighter at the top, and the exhibit lighter still; the V is white.
const gradient = (id, top, bottom) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
const FILL = `<defs>${gradient('g', '#3a9cff', '#0057c8')}${gradient('e', '#7cc0ff', '#3d9bff')}</defs>`;

/** The mark at `size` px: on its rounded square (`any`), or on a full square the platform masks. */
function icon(size, shape) {
  const back =
    shape === 'any'
      ? `<path d="${MARK.tile}" fill="url(#g)"/>`
      : '<rect width="32" height="32" fill="url(#g)"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK.viewBox}" width="${size}" height="${size}">${FILL}${back}<path d="${MARK.exhibit}" fill="url(#e)"/><path d="${MARK.v}" fill="#fff"/></svg>`;
}

// Maskable and Apple icons are full squares: the platform cuts the corners, and the V's
// body stays inside the maskable safe zone (a centred circle of 40% radius).
const PNGS = [
  ['icon-192.png', 192, 'any'],
  ['icon-512.png', 512, 'any'],
  ['icon-maskable-512.png', 512, 'full'],
  ['apple-touch-icon.png', 180, 'full'],
];

writeFileSync(new URL('favicon.svg', PUBLIC), `${faviconSvg(0)}\n`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [name, size, shape] of PNGS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0;background:transparent">${icon(size, shape)}</body>`,
    );
    await page.locator('svg').screenshot({
      path: new URL(name, PUBLIC).pathname,
      omitBackground: shape === 'any',
    });
  }
} finally {
  await browser.close();
}
console.log('favicon.svg and', PNGS.map(([name]) => name).join(', '), 'written to web/public');
