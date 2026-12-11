// `vitrine record` with the real capture runner, Playwright and Chromium, on pages this file
// serves itself: the band above the page, the marks where presses land, callouts, the pointer
// kept out of screenshots, the switches that turn each off, and --read-only stopping a page's
// writes. Frames are read back with
// ffmpeg. Skipped where node, ffmpeg or Playwright's Chromium are missing.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { child } from './run-cli.ts';

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const ROOT = resolve(import.meta.dir, '..');
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-capture-video-'));
const IN = join(HOME, 'in');
mkdirSync(IN, { recursive: true });
const W = 800;
const H = 500;

/**
 * The environment of every child here: this process's, without Vitrine's own variables, with
 * the store and Claude folder in HOME above. HOME is the user's real one: other test files set
 * process.env.HOME for the rest of a `bun test tests` run, and Playwright looks for its
 * browsers under HOME (~/.cache/ms-playwright on Linux), so a recorder started with theirs
 * finds none.
 */
function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITRINE_')) env[key] = value;
  }
  return Object.assign(
    env,
    { HOME: userInfo().homedir, VITRINE_HOME: HOME, CLAUDE_CONFIG_DIR: join(HOME, 'claude') },
    extra,
  );
}

async function chromiumWorks(): Promise<boolean> {
  if (!Bun.which('node') || !Bun.which('ffmpeg')) return false;
  // a browser that can record: Playwright's own ffmpeg is needed too
  const probe = `const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ recordVideo: { dir: process.argv[1] } });
  await context.newPage();
  await context.close();
  await browser.close();
})().then(() => process.exit(0), () => process.exit(1));`;
  try {
    const dir = join(HOME, 'probe');
    const ran = await child(['node', '-e', probe, dir], {
      cwd: ROOT,
      env: childEnv(),
      deadlineMs: 60_000,
    });
    return ran.code === 0;
  } catch {
    return false;
  }
}
const READY = await chromiumWorks();

// Each test records a few seconds of video in a real browser, then converts it.
setDefaultTimeout(150_000);

// The page runs under a strict Content-Security-Policy with Trusted Types, so everything the
// recorder draws is proven to work there too.
const CSP =
  "default-src 'none'; style-src 'self'; script-src 'self'; frame-src 'self'; " +
  "connect-src 'self'; require-trusted-types-for 'script'";
const FILES: Record<string, [string, string]> = {
  '/': [
    'text/html',
    `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/page.css">
</head><body><header></header>
<button id="count">Count 0</button><input id="name" aria-label="Name"><button id="go">Go</button>
<div id="target"></div><iframe src="/frame" title="frame"></iframe><p id="log">-</p>
<script src="/page.js"></script></body></html>`,
  ],
  '/page.css': [
    'text/css',
    `body { margin: 0; background: #fff; font: 16px sans-serif; }
header { height: 40px; background: #2b3a55; }
#count { position: absolute; left: 60px; top: 100px; width: 140px; height: 40px; }
#name { position: absolute; left: 60px; top: 170px; width: 220px; height: 32px; }
#go { position: absolute; left: 300px; top: 170px; width: 80px; height: 32px; }
#target { position: absolute; left: 420px; top: 100px; width: 200px; height: 80px; background: #e8f0ff; }
iframe { position: absolute; left: 60px; top: 260px; width: 300px; height: 100px; border: 0; }
#log { position: absolute; left: 60px; top: 400px; margin: 0; }`,
  ],
  '/page.js': [
    'text/javascript',
    `let n = 0;
const count = document.getElementById('count');
count.addEventListener('click', () => { count.textContent = 'Count ' + ++n; });
document.getElementById('go').addEventListener('click', () => {
  document.getElementById('log').textContent = 'go';
});`,
  ],
  '/frame': [
    'text/html',
    '<!doctype html><link rel="stylesheet" href="/frame.css"><body><button>In frame</button></body>',
  ],
  '/frame.css': ['text/css', 'body { margin: 10px; background: #f4f4f5; }'],
  // A page that reads, then writes as it loads.
  '/writes': [
    'text/html',
    '<!doctype html><body><p id="done">-</p><script src="/writes.js"></script></body>',
  ],
  '/writes.js': [
    'text/javascript',
    `const said = (r) => (r.ok ? 'ok' : 'no');
Promise.allSettled([
  fetch('/api/items').then(said),
  fetch('/api/items', { method: 'POST', body: '{}' }).then(said),
  fetch('/api/items/7?token=x', { method: 'DELETE' }).then(said),
]).then((all) => {
  document.getElementById('done').textContent = all.map((a) => a.value || 'blocked').join(' ');
});`,
  ],
};

/** The API calls the pages made, as the server saw them: "GET /api/items". */
const calls: string[] = [];

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      calls.push(`${request.method} ${pathname}`);
      return Response.json({ ok: true });
    }
    const file = FILES[pathname];
    if (!file) return new Response('not found', { status: 404 });
    const [type, body] = file;
    return new Response(body, {
      headers: { 'content-type': type, 'content-security-policy': CSP },
    });
  },
});
const URL_ = `http://127.0.0.1:${server.port}/`;

afterAll(() => {
  server.stop(true);
  rmSync(HOME, { recursive: true, force: true });
});

// Every helper the runner offers, and every kind of input that should leave a mark.
writeFileSync(
  join(IN, 'full.mjs'),
  `const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
export default async ({ page, step, shot, pause, callout }) => {
  await step('Count twice on the same spot');
  const count = page.locator('#count');
  const at = await center(count);
  await count.click();
  await count.click();
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, at);
  console.log(JSON.stringify({ hit, text: await count.textContent() }));
  await step('');
  const started = Date.now();
  await page.mouse.click(700, 420);
  console.log(JSON.stringify({ clickMs: Date.now() - started }));
  await pause(700);
  await page.mouse.click(700, 300);
  await shot('Right after a click');
  await page.locator('#target').dblclick();
  await page.locator('#target').click({ button: 'right' });
  await page.locator('#name').fill('Ada');
  const inFrame = page.frameLocator('iframe').getByRole('button');
  console.log(JSON.stringify({ frame: await center(inFrame) }));
  await inFrame.click();
  await page.locator('#go').focus();
  await page.keyboard.press('Enter');
  await page.getByText('go', { exact: true }).waitFor();
  await callout(page.locator('#target'), 'This box is the target.', { zoom: false });
  await callout(page.locator('#go'), 'Observed: nothing\\nExpected: the log says go', {
    title: 'The Go button',
    tone: 'issue',
  });
  await pause(300);
};
`,
);

// A script written for the recorder before the band and the marks: step, click, shot, pause.
writeFileSync(
  join(IN, 'old.mjs'),
  `export default async ({ page, step, shot, pause }) => {
  await step('Count once');
  await page.getByRole('button', { name: 'Count 0' }).click();
  await page.getByText('Count 1').waitFor();
  const started = Date.now();
  await page.mouse.click(700, 420);
  console.log(JSON.stringify({ clickMs: Date.now() - started }));
  await pause(800);
  await shot('Counted');
};
`,
);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Event {
  t: number;
  type: string;
  x?: number;
  y?: number;
  key?: string;
  frame?: boolean;
  box?: Box | null;
  shown?: boolean;
  mode?: string | null;
  region?: Box;
  targets?: Box[];
  zoom?: number;
  lens?: Box | null;
}

interface Recorded {
  out: string;
  dir: string;
  video: string;
  size: { width: number; height: number };
  result: {
    lead: number;
    chapters: { t: number; label: string }[];
    events: Event[];
    band: { height: number } | null;
    pointer: string | null;
    shots: { path: string }[];
  };
  logged: Record<string, unknown>;
}

async function record(script: string, flags: string[] = []): Promise<Recorded> {
  const env = childEnv({ CLAUDE_CODE_SESSION_ID: 'capture-video' });
  const args = ['record', script, '--url', URL_, '-t', 'Test', '--viewport', `${W}x${H}`];
  const run = await child([process.execPath, MAIN, ...args, ...flags, '--dry-run'], {
    cwd: IN,
    env,
    deadlineMs: 140_000,
  });
  if (run.code !== 0) throw new Error(`record failed (${run.code}):\n${run.out}\n${run.err}`);
  const dir = /the captures are in (.+)$/m.exec(run.out)?.[1];
  const video = /^would add video "[^"]*" \([^)]*\): (.+)$/m.exec(run.out)?.[1];
  if (!dir || !video) throw new Error(`unexpected output:\n${run.out}`);
  const probe = await child([
    'ffprobe',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0:s=x',
    video,
  ]);
  const [width, height] = probe.out.trim().split('x').map(Number);
  const logged: Record<string, unknown> = {};
  for (const line of run.out.split('\n')) {
    if (line.startsWith('{')) Object.assign(logged, JSON.parse(line));
  }
  return {
    out: run.out,
    dir,
    video,
    size: { width: width ?? 0, height: height ?? 0 },
    result: JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')),
    logged,
  };
}

/** One frame (or a still image) as RGB bytes, `width` pixels a row. */
async function frame(file: string, seconds: number | null): Promise<Uint8Array> {
  const out = join(HOME, `frame-${Math.random().toString(36).slice(2)}.rgb`);
  const seek = seconds === null ? [] : ['-ss', Math.max(0, seconds).toFixed(3)];
  await child([
    'ffmpeg',
    '-v',
    'error',
    '-y',
    ...seek,
    '-i',
    file,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    out,
  ]);
  const bytes = new Uint8Array(readFileSync(out));
  rmSync(out);
  return bytes;
}

type Pixel = [number, number, number];
const pixel = (rgb: Uint8Array, width: number, x: number, y: number): Pixel => {
  const i = (Math.round(y) * width + Math.round(x)) * 3;
  return [rgb[i] ?? 0, rgb[i + 1] ?? 0, rgb[i + 2] ?? 0];
};
const light = ([r, g, b]: Pixel) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The marks' blue (#0a84ff), allowing for video compression. */
const blue = ([r, g, b]: Pixel) => b > 180 && r < 110 && g > 90 && g < 180;

/** Pixels in a square around (x, y) that pass `test`. */
function around(
  rgb: Uint8Array,
  width: number,
  x: number,
  y: number,
  radius: number,
  test: (p: Pixel) => boolean,
): number {
  let n = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (test(pixel(rgb, width, x + dx, y + dy))) n++;
    }
  }
  return n;
}

/** Bright pixels (text) in a band of rows. */
function brightIn(rgb: Uint8Array, width: number, top: number, bottom: number): number {
  let n = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < width; x++) if (light(pixel(rgb, width, x, y)) > 170) n++;
  }
  return n;
}

const keep = (r: Recorded) => rmSync(r.dir, { recursive: true, force: true });
const byType = (r: Recorded, type: string) => r.result.events.filter((e) => e.type === type);

describe.skipIf(!READY)('recording format', () => {
  let full: Recorded;
  let noBand: Recorded;

  test('the video is the page with the band above it; subtitles stay in the band', async () => {
    full = await record('full.mjs');
    const band = full.result.band?.height ?? 0;
    expect(band).toBeGreaterThan(40);
    expect(full.size).toEqual({ width: W, height: H + band });
    const lead = full.result.lead;
    const [first, cleared] = full.result.chapters;
    expect(first?.label).toBe('Count twice on the same spot');
    expect(cleared?.label).toBe('');
    // half a second into the subtitle: its text in the band; after step('') the band is empty
    const during = await frame(full.video, (first?.t ?? 0) - lead + 0.5);
    expect(brightIn(during, W, 0, band)).toBeGreaterThan(80);
    const after = await frame(full.video, (cleared?.t ?? 0) - lead + 0.5);
    expect(brightIn(after, W, 0, band - 2)).toBeLessThan(5);
    // the page starts right under the band: its header's colour fills the first page row
    for (const x of [5, W / 2, W - 5]) {
      const [r, g, b] = pixel(during, W, x, band + 1);
      expect(Math.abs(r - 0x2b) + Math.abs(g - 0x3a) + Math.abs(b - 0x55)).toBeLessThan(30);
    }
  });

  test('presses leave a mark where they land, and still reach the control under the pointer', async () => {
    const band = full.result.band?.height ?? 0;
    const lead = full.result.lead;
    expect(full.result.pointer).toBe('playwright');
    expect(full.logged).toMatchObject({ hit: 'count', text: 'Count 2' });
    const blank = byType(full, 'press').find((e) => e.x === 700 && e.y === 420);
    expect(blank).toBeDefined();
    const t = (blank?.t ?? 0) - lead;
    const before = await frame(full.video, t - 1.2);
    const at = await frame(full.video, t + 0.1);
    expect(around(before, W, 700, 420 + band, 6, blue)).toBe(0);
    expect(around(at, W, 700, 420 + band, 6, blue)).toBeGreaterThan(20);
    // a double-click, a right-click, typing, a click in a frame and Enter on a button
    expect(byType(full, 'double')).toHaveLength(1);
    expect(byType(full, 'right')).toHaveLength(1);
    expect(byType(full, 'type')[0]?.box).toMatchObject({ x: 60, y: 170 });
    const inFrame = byType(full, 'press').find((e) => e.frame);
    const expected = full.logged.frame as { x: number; y: number };
    expect(Math.abs((inFrame?.x ?? 0) - expected.x)).toBeLessThan(2);
    expect(Math.abs((inFrame?.y ?? 0) - expected.y)).toBeLessThan(2);
    expect(byType(full, 'activate')[0]).toMatchObject({ key: 'Enter', box: { x: 300, y: 170 } });
    // the pointer glides to each target and waits for it there
    expect(full.logged.clickMs as number).toBeGreaterThanOrEqual(450);
  });

  test("a callout's cutout lines up with its element below the band", async () => {
    const band = full.result.band?.height ?? 0;
    const [shown] = byType(full, 'callout');
    expect(shown).toMatchObject({
      shown: true,
      mode: 'in place',
      region: { x: 420, y: 100, width: 200, height: 80 },
    });
    const rgb = await frame(full.video, (shown?.t ?? 0) - full.result.lead + 1);
    const y = 140 + band;
    // inside the element: not dimmed; just outside the cutout and its ring: dimmed
    expect(light(pixel(rgb, W, 520, y))).toBeGreaterThan(220);
    expect(light(pixel(rgb, W, 424, y))).toBeGreaterThan(220);
    expect(light(pixel(rgb, W, 616, y))).toBeGreaterThan(220);
    expect(light(pixel(rgb, W, 402, y))).toBeLessThan(160);
    expect(light(pixel(rgb, W, 638, y))).toBeLessThan(160);
    expect(light(pixel(rgb, W, 520, 100 + band - 14))).toBeLessThan(160);
  });

  test('a small target gets a magnified close-up with its card, in the issue tone', async () => {
    const band = full.result.band?.height ?? 0;
    const closeUp = byType(full, 'callout')[1];
    expect(closeUp).toMatchObject({
      shown: true,
      mode: 'close-up',
      targets: [{ x: 300, y: 170, width: 80, height: 32 }],
    });
    const zoom = closeUp?.zoom ?? 0;
    const region = closeUp?.region ?? { x: 0, y: 0, width: 0, height: 0 };
    const lens = closeUp?.lens ?? { x: 0, y: 0, width: 0, height: 0 };
    expect(zoom).toBeGreaterThanOrEqual(1.25);
    expect(lens.width).toBeCloseTo(region.width * zoom, 0);
    const rgb = await frame(full.video, (closeUp?.t ?? 0) - full.result.lead + 1);
    // the page, enlarged and not dimmed, in the lens; the button outlined in red where it sits there
    expect(light(pixel(rgb, W, lens.x + 6, lens.y + 6 + band))).toBeGreaterThan(220);
    const red = ([r, g, b]: Pixel) => r > 190 && g < 120 && b < 110;
    const edgeX = lens.x + (340 - region.x) * zoom;
    const edgeY = lens.y + (170 - region.y) * zoom - 3 + band;
    expect(around(rgb, W, edgeX, edgeY, 4, red)).toBeGreaterThan(5);
    // the rest of the page is dimmed
    expect(light(pixel(rgb, W, 760, 460 + band))).toBeLessThan(160);
  });

  test('screenshots taken during a recording show the page only', async () => {
    const [shot] = full.result.shots;
    expect(shot).toBeDefined();
    const rgb = await frame(shot?.path ?? '', null);
    expect(around(rgb, W, 700, 300, 30, (p) => light(p) < 240)).toBe(0);
    keep(full);
  });

  test('--no-band: the video is the page size and the subtitle is drawn over its bottom', async () => {
    noBand = await record('old.mjs', ['--no-band']);
    expect(noBand.result.band).toBeNull();
    expect(noBand.size).toEqual({ width: W, height: H });
    const [first] = noBand.result.chapters;
    const rgb = await frame(noBand.video, (first?.t ?? 0) - noBand.result.lead + 0.5);
    expect(around(rgb, W, W / 2, H - 34, 8, (p) => light(p) < 60)).toBeGreaterThan(100);
    // marks and the pointer stay on
    expect(byType(noBand, 'press').length).toBeGreaterThan(0);
    keep(noBand);
  });

  test('an older script gets the band; --no-pointer and --no-marks draw nothing and add no wait', async () => {
    const plain = await record('old.mjs', ['--no-pointer', '--no-marks']);
    const band = plain.result.band?.height ?? 0;
    expect(band).toBeGreaterThan(40);
    expect(plain.size).toEqual({ width: W, height: H + band });
    expect(plain.result.pointer).toBeNull();
    expect(plain.result.events).toEqual([]);
    expect(plain.logged.clickMs as number).toBeLessThan(400);
    const rgb = await frame(
      plain.video,
      (plain.result.chapters[0]?.t ?? 0) - plain.result.lead + 2,
    );
    expect(around(rgb, W, 700, 420 + band, 30, (p) => light(p) < 240)).toBe(0);
    keep(plain);
  });

  test('vitrine shot draws no pointer and no marks', async () => {
    writeFileSync(
      join(IN, 'click.mjs'),
      'export default async ({ page }) => { await page.mouse.click(700, 420); };\n',
    );
    const env = childEnv();
    const args = ['shot', 'click.mjs', '--url', URL_, '-t', 'Shot', '--viewport', `${W}x${H}`];
    const run = await child([process.execPath, MAIN, ...args, '--scale', '1', '--dry-run'], {
      cwd: IN,
      env,
      deadlineMs: 60_000,
    });
    expect(run.code).toBe(0);
    const file = /^would add image "Shot" \([^)]*\): (.+)$/m.exec(run.out)?.[1] ?? '';
    expect(existsSync(file)).toBe(true);
    const rgb = await frame(file, null);
    expect(around(rgb, W, 700, 420, 30, (p) => light(p) < 240)).toBe(0);
  });

  test('--read-only stops every request that is not GET, HEAD or OPTIONS, and lists them', async () => {
    const env = childEnv();
    const shoot = (...extra: string[]) =>
      child(
        [
          process.execPath,
          MAIN,
          'shot',
          '--url',
          `${URL_}writes`,
          '-t',
          'Writes',
          '--dry-run',
          ...extra,
        ],
        { cwd: IN, env, deadlineMs: 60_000 },
      );
    // Without it the page's writes arrive: the page really writes.
    calls.length = 0;
    expect((await shoot()).code).toBe(0);
    expect(calls.sort()).toEqual(['DELETE /api/items/7', 'GET /api/items', 'POST /api/items']);

    calls.length = 0;
    const run = await shoot('--read-only');
    expect(run.code).toBe(0);
    expect(calls).toEqual(['GET /api/items']);
    expect(run.out).toContain('read-only: blocked 2 requests that write');
    expect(run.out).toMatch(/^ {2}POST \/api\/items$/m);
    // The path only: never the query, which may carry a token.
    expect(run.out).toMatch(/^ {2}DELETE \/api\/items\/7$/m);
    expect(run.out).not.toContain('token=x');
  });
});
