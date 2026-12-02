// `vitrine shot` and `vitrine record`: drive capture/run.mjs under Node, then
// publish what it made. The runner writes result.json into a temp folder.
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Db } from '../core/db.ts';
import { ffmpeg, videoDuration } from '../core/media.ts';
import { captureRunner } from '../core/paths.ts';
import { addItem } from '../core/store.ts';
import type { Chapter, ItemMeta } from '../shared/types.ts';
import { type CommandSpec, die, type Input, type OptionSpec } from './args.ts';
import { CAPTION, isFile, openSession, report, SECTION, TITLE, warn } from './common.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Shot {
  path: string;
  title: string;
  caption: string | null;
  what: string | null;
}

interface CaptureResult {
  ok: boolean;
  error: string | null;
  /** Where the page was when the script failed. */
  url: string | null;
  pageErrors: string[];
  shots: Shot[];
  chapters: Chapter[];
  video: string | null;
  /** Seconds of blank page before the first load finished. */
  lead: number;
  crop: Rect | null;
  viewport: { width: number; height: number } | null;
  browser: string | null;
}

const TRANSCODE_MS = 15 * 60_000;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function toRect(v: unknown): Rect | null {
  const r = obj(v);
  const [x, y, w, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
  return x !== null && y !== null && w !== null && h !== null ? { x, y, w, h } : null;
}

function readResult(dir: string, exitCode: number): CaptureResult {
  let raw: Record<string, unknown>;
  try {
    raw = obj(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')));
  } catch {
    raw = { ok: false, error: `capture runner exited with code ${exitCode}` };
  }
  const viewport = obj(raw.viewport);
  const width = num(viewport.width);
  const height = num(viewport.height);
  return {
    ok: raw.ok === true,
    error: text(raw.error),
    url: text(raw.url),
    pageErrors: list(raw.pageErrors).map(String),
    shots: list(raw.shots).flatMap((s) => {
      const shot = obj(s);
      const path = text(shot.path);
      if (!path) return [];
      return [
        {
          path,
          title: text(shot.title) ?? 'Screenshot',
          caption: text(shot.caption),
          what: text(shot.what),
        },
      ];
    }),
    chapters: list(raw.chapters).flatMap((c) => {
      const chapter = obj(c);
      const t = num(chapter.t);
      const label = text(chapter.label);
      return t !== null && label ? [{ t, label }] : [];
    }),
    video: text(raw.video),
    lead: num(raw.lead) ?? 0,
    crop: toRect(raw.crop),
    viewport: width !== null && height !== null ? { width, height } : null,
    browser: text(raw.browser),
  };
}

function failureText(result: CaptureResult): string {
  let out = result.error ?? 'unknown error';
  if (result.url) out += `\npage was at: ${result.url}`;
  for (const line of result.pageErrors.slice(0, 5)) out += `\npage error: ${line}`;
  return out;
}

export function parseRect(value: string): Rect {
  const parts = value.replaceAll('x', ',').split(',');
  const numbers = parts.map((p) => Math.trunc(Number(p)));
  const [x, y, w, h] = numbers;
  if (
    parts.length !== 4 ||
    parts.some((p) => p.trim() === '') ||
    x === undefined ||
    y === undefined ||
    w === undefined ||
    h === undefined ||
    numbers.some((n) => !Number.isFinite(n))
  ) {
    die(`expected X,Y,W,H, got '${value}'`);
  }
  return { x, y, w, h };
}

export function parseViewport(value: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(value.trim().toLowerCase());
  if (!match) die(`expected WIDTHxHEIGHT, got '${value}'`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function capture(
  mode: 'shot' | 'record',
  input: Input,
): Promise<{ dir: string; result: CaptureResult }> {
  if (!Bun.which('node')) die('node is needed for record and shot');
  const given = input.str('script');
  const script = given ? resolve(given) : null;
  if (script && !isFile(script)) die(`no such script: ${script}`);
  const url = input.str('url') ?? null;
  if (!script && !url) die('give --url, a script, or both');
  const { width, height } = parseViewport(input.str('viewport') ?? '1280x800');
  const storageState = input.str('storage-state');
  const opts: Record<string, unknown> = {
    mode,
    cwd: process.cwd(),
    script,
    url,
    baseUrl: input.str('base-url') ?? null,
    title: input.str('title') ?? null,
    width,
    height,
    headed: input.flag('headed'),
    storageState: storageState ? resolve(storageState) : null,
    timeout: input.num('timeout'),
    wait: input.num('wait'),
  };
  if (mode === 'record') {
    Object.assign(opts, {
      slowmo: input.num('slowmo'),
      cursor: !input.flag('no-cursor'),
      seconds: input.num('seconds'),
      cropSelector: input.str('crop-selector') ?? null,
    });
  } else {
    const clip = input.str('clip');
    const rect = clip ? parseRect(clip) : null;
    Object.assign(opts, {
      selector: input.str('selector') ?? null,
      full: input.flag('full'),
      scale: input.num('scale'),
      clip: rect && { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
    });
  }
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-'));
  opts.outDir = dir;
  const proc = Bun.spawn(['node', captureRunner(), JSON.stringify(opts)], {
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  const code = await proc.exited;
  return { dir, result: readResult(dir, code) };
}

function publishShots(
  db: Db,
  sid: string,
  result: CaptureResult,
  caption: string | null,
  section: string | null,
): void {
  for (const shot of result.shots) {
    const id = addItem(db, sid, {
      kind: 'image',
      title: shot.title,
      caption: shot.caption ?? caption,
      section,
      src: shot.path,
      meta: { viewport: result.viewport },
    });
    report(sid, id, 'image', shot.title, shot.what);
  }
}

async function shot(input: Input): Promise<void> {
  const { db, sid } = openSession(input);
  const { dir, result } = await capture('shot', input);
  try {
    if (!result.ok) die(`screenshot failed, nothing published\n${failureText(result)}`, 1);
    publishShots(db, sid, result, input.str('caption') ?? null, input.str('section') ?? null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const nonEmpty = (path: string) => isFile(path) && statSync(path).size > 0;
const round2 = (n: number) => Math.round(n * 100) / 100;

async function record(input: Input): Promise<void> {
  const { db, sid } = openSession(input);
  const { dir, result } = await capture('record', input);
  try {
    if (!result.ok) {
      let kept: string | null = null;
      if (result.video && isFile(result.video)) {
        kept = join(tmpdir(), `vitrine-failed-${sid.slice(0, 8)}.webm`);
        copyFileSync(result.video, kept);
      }
      const where = kept ? ` (video up to the failure: ${kept})` : '';
      die(`recording failed, nothing published${where}\n${failureText(result)}`, 1);
    }
    const video = result.video;
    if (!video || !isFile(video)) die('recording produced no video', 1);
    const cropArg = input.str('crop');
    let lead = input.flag('keep-lead') ? 0 : result.lead;
    let crop = cropArg ? parseRect(cropArg) : result.crop;
    let final = video;
    if (Bun.which('ffmpeg') && !input.flag('raw')) {
      const out = join(dir, 'video.mp4');
      const args = ['-ss', lead.toFixed(2), '-i', video];
      if (crop) {
        const { x, y, w, h } = crop;
        args.push('-vf', `crop=${w - (w % 2)}:${h - (h % 2)}:${x}:${y}`);
      }
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
      args.push('-movflags', '+faststart', '-an', out);
      if (ffmpeg(args, TRANSCODE_MS) && nonEmpty(out)) {
        final = out;
      } else {
        lead = 0;
        crop = null;
        warn('ffmpeg could not convert the video; keeping the raw webm');
      }
    } else {
      if (crop || input.str('crop-selector')) warn('cropping needs ffmpeg; publishing uncropped');
      lead = 0;
      crop = null;
    }
    const chapters = result.chapters.map((c) => ({
      t: round2(Math.max(0, c.t - lead)),
      label: c.label,
    }));
    const meta: ItemMeta = {
      duration: videoDuration(final),
      chapters,
      crop,
      viewport: result.viewport,
      url: input.str('url') ?? null,
      browser: result.browser,
    };
    const title = input.str('title');
    const section = input.str('section') ?? null;
    const id = addItem(db, sid, {
      kind: 'video',
      title,
      caption: input.str('caption') ?? null,
      section,
      src: final,
      meta,
    });
    let detail = meta.duration ? `${meta.duration} s` : 'length unknown';
    if (crop) detail += `, cropped to ${crop.w}x${crop.h}`;
    if (chapters.length > 0) detail += `, ${chapters.length} chapters`;
    report(sid, id, 'video', title, detail);
    publishShots(db, sid, result, null, section);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BROWSER: OptionSpec[] = [
  { name: 'url', type: 'string', help: 'page to open first' },
  {
    name: 'base-url',
    type: 'string',
    metavar: 'URL',
    help: 'base for relative URLs in the script',
  },
  {
    name: 'viewport',
    type: 'string',
    metavar: 'WxH',
    default: '1280x800',
    help: 'window size, WIDTHxHEIGHT (default 1280x800)',
  },
  {
    name: 'storage-state',
    type: 'string',
    metavar: 'FILE',
    help: 'Playwright storage state JSON, to start logged in',
  },
  {
    name: 'wait',
    type: 'int',
    metavar: 'MS',
    default: 0,
    help: 'extra milliseconds to wait at the end',
  },
  {
    name: 'timeout',
    type: 'int',
    metavar: 'SECONDS',
    default: 180,
    help: 'give up after this many seconds (default 180)',
  },
  { name: 'headed', type: 'boolean', help: 'show the browser window' },
];

const SCRIPT_HELP =
  'module exporting default async ({ page, context, browser, step, shot, pause }) => {}';

export const CAPTURE: CommandSpec[] = [
  {
    name: 'shot',
    group: 'publish',
    summary: 'Take a screenshot in a headless browser and attach it',
    details: [
      'Opens --url, runs the script if one is given (to reach a state that needs clicks), then ' +
        'captures the window, one element (--selector), a rectangle (--clip) or the whole page ' +
        '(--full). Inside the script, shot(title, { selector, fullPage, caption }) publishes ' +
        'extra screenshots along the way. A selector that matches nothing publishes nothing.',
      'Success prints what was captured: element <selector>, full page, clipped, or the window ' +
        'size. Needs node and Playwright (vitrine setup-browser).',
    ],
    session: true,
    args: [{ name: 'script', count: '?', help: SCRIPT_HELP }],
    options: [
      { ...TITLE, required: true },
      CAPTION,
      {
        ...SECTION,
        help: `${SECTION.help}; screenshots from shot() in the script go there too`,
      },
      ...BROWSER,
      { name: 'selector', type: 'string', metavar: 'CSS', help: 'capture only this element' },
      {
        name: 'clip',
        type: 'string',
        metavar: 'X,Y,W,H',
        help: 'capture only this rectangle of the viewport',
      },
      { name: 'full', type: 'boolean', help: 'capture the whole scrollable page' },
      { name: 'scale', type: 'int', default: 2, help: 'device pixel ratio (default 2)' },
    ],
    examples: [
      'vitrine shot --url http://localhost:3000/cart/42 -t "Cart overview"',
      'vitrine shot --url http://localhost:3000 -t "Home page" --selector header',
      'vitrine shot --url http://localhost:3000/cart/42 -t "Before: total" --section Before',
      'vitrine shot open-dialog.mjs --url http://localhost:3000/cart/42 -t "Upgrade dialog"',
    ],
    run: shot,
  },
  {
    name: 'record',
    group: 'publish',
    summary: 'Record a video in a headless browser and attach it',
    details: [
      'Opens --url, then runs the script; without a script the page is recorded for --seconds. ' +
        'In the script, step(text) shows a caption and marks a chapter, shot(title, { selector, ' +
        'fullPage, caption }) publishes a screenshot taken at that moment, and pause(ms) holds ' +
        'the frame. The video shows a pointer, click pulses and the caption bar.',
      'With ffmpeg the blank lead-in is cut, --crop/--crop-selector are applied and the video ' +
        'is stored as MP4. Success prints the length, crop and chapter count. A script error ' +
        'publishes nothing and keeps the video up to the failure in the temp folder.',
    ],
    session: true,
    args: [{ name: 'script', count: '?', help: SCRIPT_HELP }],
    options: [
      { ...TITLE, required: true },
      CAPTION,
      {
        ...SECTION,
        help: `${SECTION.help}; screenshots from shot() in the script go there too`,
      },
      ...BROWSER,
      {
        name: 'seconds',
        type: 'float',
        default: 3,
        help: 'length when there is no script (default 3)',
      },
      {
        name: 'slowmo',
        type: 'int',
        metavar: 'MS',
        default: 150,
        help: 'milliseconds between actions (default 150)',
      },
      {
        name: 'crop',
        type: 'string',
        metavar: 'X,Y,W,H',
        help: 'crop the video to this rectangle',
      },
      {
        name: 'crop-selector',
        type: 'string',
        metavar: 'CSS',
        help: 'crop the video to this element (first match, measured when the script ends)',
      },
      { name: 'no-cursor', type: 'boolean', help: 'do not draw the pointer' },
      { name: 'keep-lead', type: 'boolean', help: 'keep the blank page-load lead-in' },
      { name: 'raw', type: 'boolean', help: "keep Playwright's webm, skip ffmpeg" },
    ],
    examples: [
      'vitrine record flow.mjs --url http://localhost:3000/cart/42 -t "Removing a coupon"',
      'vitrine record --url http://localhost:3000 --seconds 5 -t "Home page loading"',
      'vitrine record fix.mjs --url http://localhost:3000 -t "After: save works" --section After',
    ],
    run: record,
  },
];
