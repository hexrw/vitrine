// `vitrine shot` and `vitrine record`: drive capture/run.mjs under Node, then
// publish what it made, or with --dry-run say what it would publish and keep it.
// The runner writes result.json into a temp folder.
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Db, open } from '../core/db.ts';
import { ffmpeg, videoDuration } from '../core/media.ts';
import { captureRunner } from '../core/paths.ts';
import { addItem } from '../core/store.ts';
import type { Chapter, ItemMeta, WorkRecord } from '../shared/types.ts';
import { type CommandSpec, die, type Input, type OptionSpec } from './args.ts';
import {
  attachEvidence,
  CAPTION,
  FOR,
  forRecords,
  hintGaps,
  isFile,
  openSession,
  printAdded,
  printView,
  SECTION,
  sessionId,
  TITLE,
  warn,
} from './common.ts';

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

/** The subtitle band capture/band.mjs drew: one image per text, laid over the strip in turn. */
interface Band {
  width: number;
  height: number;
  /** Seconds from the start of the recording; the last one runs to the end (end null). */
  segments: { start: number; end: number | null; image: string }[];
  /** Texts too long for the band, shown cut. */
  cut: string[];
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
  /** Seconds from the page opening to the end of the run. */
  seconds: number | null;
  band: Band | null;
  /** --read-only: the requests aborted (the first ones) and how many in all; null without it. */
  blocked: { total: number; requests: { method: string; path: string }[] } | null;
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

function toBand(v: unknown): Band | null {
  const band = obj(v);
  const width = num(band.width);
  const height = num(band.height);
  if (width === null || height === null || width <= 0 || height <= 0) return null;
  const segments = list(band.segments).flatMap((s) => {
    const segment = obj(s);
    const start = num(segment.start);
    const image = text(segment.image);
    return start !== null && image ? [{ start, end: num(segment.end), image }] : [];
  });
  if (segments.length === 0) return null;
  return { width, height, segments, cut: list(band.cut).flatMap((t) => text(t) ?? []) };
}

/** What --read-only aborted, as the runner reports it. */
function blockedOf(value: unknown): CaptureResult['blocked'] {
  if (!value || typeof value !== 'object') return null;
  const raw = obj(value);
  const requests = list(raw.requests).flatMap((r) => {
    const request = obj(r);
    const method = text(request.method);
    const path = text(request.path);
    return method && path ? [{ method, path }] : [];
  });
  return { total: num(raw.total) ?? requests.length, requests };
}

/** The most blocked requests printed after a run; the rest are counted. */
const BLOCKED_SHOWN = 20;

/** --read-only: what the run aborted, after its own output; nothing without the option. */
function printBlocked(result: CaptureResult): void {
  const blocked = result.blocked;
  if (!blocked) return;
  if (blocked.total === 0) {
    console.log('read-only: no request that writes was made');
    return;
  }
  const what =
    blocked.total === 1 ? '1 request that writes' : `${blocked.total} requests that write`;
  console.log(`read-only: blocked ${what}:`);
  for (const r of blocked.requests.slice(0, BLOCKED_SHOWN)) console.log(`  ${r.method} ${r.path}`);
  const more = blocked.total - Math.min(blocked.requests.length, BLOCKED_SHOWN);
  if (more > 0) console.log(`  and ${more} more`);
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
    blocked: blockedOf(raw.blocked),
    lead: num(raw.lead) ?? 0,
    crop: toRect(raw.crop),
    viewport: width !== null && height !== null ? { width, height } : null,
    browser: text(raw.browser),
    seconds: num(raw.seconds),
    band: toBand(raw.band),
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

const WIDTH_MIN = 320;
const WIDTH_MAX = 2560;
const WIDTHS_MAX = 4;

/** The widths of `--widths 1440,400`, each once, in the order given. */
export function parseWidths(value: string): number[] {
  const parts = value.split(',').map((p) => p.trim());
  const widths = [...new Set(parts.map(Number))];
  if (
    parts.some((p) => !/^\d+$/.test(p)) ||
    widths.some((w) => w < WIDTH_MIN || w > WIDTH_MAX) ||
    widths.length > WIDTHS_MAX
  ) {
    die(
      `--widths: at most ${WIDTHS_MAX} widths from ${WIDTH_MIN} to ${WIDTH_MAX}, separated by ` +
        `commas, such as 1440,400; got '${value}'`,
    );
  }
  return widths;
}

const isAddress = (text: string | undefined) => !!text && /^https?:\/\//i.test(text);

/** The page to open first: --url, or a web address given in the script's place. */
function pageUrl(input: Input): string | null {
  const given = input.str('script');
  const url = input.str('url');
  if (!isAddress(given)) return url ?? null;
  if (url) die('give the page once: as the argument or with --url');
  return given ?? null;
}

interface Taken {
  dir: string;
  result: CaptureResult;
}

/** One run of the browser; `atWidth` is the window's width in place of --viewport's. */
async function capture(
  mode: 'shot' | 'record',
  input: Input,
  atWidth: number | null = null,
): Promise<Taken> {
  const profile = input.str('profile');
  const storageState = input.str('storage-state');
  if (profile && storageState) {
    die('give --profile or --storage-state, not both: a profile keeps its own login');
  }
  if (!Bun.which('node')) die('node is needed for record and shot');
  const url = pageUrl(input);
  const given = isAddress(input.str('script')) ? undefined : input.str('script');
  const script = given ? resolve(given) : null;
  if (script && !isFile(script)) die(`no such script: ${script}`);
  if (!script && !url) die('give --url, a script, or both');
  const viewport = parseViewport(input.str('viewport') ?? '1280x800');
  const width = atWidth ?? viewport.width;
  const height = viewport.height;
  const navTimeout = input.num('nav-timeout') ?? 45;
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
    profile: profile ? resolve(profile) : null,
    storageState: storageState ? resolve(storageState) : null,
    navTimeout: navTimeout * 1000,
    actionTimeout: (input.num('action-timeout') ?? 15) * 1000,
    timeout: input.num('timeout') ?? Math.max(180, navTimeout + 120),
    wait: input.num('wait'),
    readOnly: input.flag('read-only'),
  };
  if (mode === 'record') {
    const crop = input.str('crop');
    Object.assign(opts, {
      slowmo: input.num('slowmo'),
      pointer: !input.flag('no-pointer') && !input.flag('no-cursor'),
      marks: !input.flag('no-marks'),
      // the band is laid over the video by ffmpeg; without it the subtitles go on the page
      band: !input.flag('no-band') && converts(input),
      pace: input.num('pace'),
      seconds: input.num('seconds'),
      crop: crop ? parseRect(crop) : null,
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
  const dir = mkdtempSync(join(tmpdir(), input.flag('dry-run') ? 'vitrine-dry-run-' : 'vitrine-'));
  opts.outDir = dir;
  const proc = Bun.spawn(['node', captureRunner(), JSON.stringify(opts)], {
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  const code = await proc.exited;
  const result = readResult(dir, code);
  printBlocked(result);
  return { dir, result };
}

async function publishShots(
  db: Db,
  sid: string,
  result: CaptureResult,
  caption: string | null,
  section: string | null,
  widths: readonly number[] = [],
): Promise<number[]> {
  const ids: number[] = [];
  for (const shot of result.shots) {
    const id = await addItem(db, sid, {
      kind: 'image',
      title: shot.title,
      caption: shot.caption ?? caption,
      section,
      src: shot.path,
      meta: { viewport: result.viewport, ...(widths.length > 0 ? { widths: [...widths] } : {}) },
    });
    printAdded(id, 'image', shot.title, shot.what);
    ids.push(id);
  }
  return ids;
}

const inSection = (section: string | null) => (section ? ` [${section}]` : '');

/** --dry-run: the lines a real run would have published, and where the captures are. */
function wouldAdd(
  kind: string,
  title: string,
  section: string | null,
  detail: string,
  path: string,
) {
  console.log(`would add ${kind} "${title}"${inSection(section)} (${detail}): ${path}`);
}

function dryRunShots(result: CaptureResult, section: string | null): void {
  for (const shot of result.shots) {
    wouldAdd('image', shot.title, section, shot.what ?? 'screenshot', shot.path);
  }
}

const keptLine = (dir: string) => `dry run: nothing published; the captures are in ${dir}`;

/** The --for records, checked before the browser starts; in a dry run too. */
function recordsFor(session: { db: Db; sid: string } | null, input: Input): WorkRecord[] {
  if (session) return forRecords(session.db, session.sid, input);
  if (input.strs('for').length > 0) forRecords(open(), sessionId(input), input);
  return [];
}

async function shot(input: Input): Promise<void> {
  const dryRun = input.flag('dry-run');
  const given = input.str('widths');
  const widths = given === undefined ? [] : parseWidths(given);
  const session = dryRun ? null : openSession(input);
  const records = recordsFor(session, input);
  // Several widths make one titled set: a section named by the title, unless one is given.
  const several = widths.length > 1 ? widths : [];
  const section = input.str('section') ?? (several.length > 0 ? input.str('title') : null) ?? null;
  const taken: Taken[] = [];
  try {
    // One run of the browser per width, so the page and the script meet that width from the start.
    for (const width of widths.length > 0 ? widths : [null]) {
      const run = await capture('shot', input, width);
      taken.push(run);
      const { result } = run;
      if (!result.ok) {
        const at = several.length > 0 ? ` at ${width} px` : '';
        const kept = dryRun ? taken.map((t) => `\n${keptLine(t.dir)}`).join('') : '';
        die(`screenshot failed${at}, nothing published\n${failureText(result)}${kept}`, 1);
      }
      if (several.length > 0) {
        for (const shot of result.shots) shot.title = `${shot.title} (${width} px)`;
      }
    }
    if (!session) {
      for (const { result } of taken) dryRunShots(result, section);
      for (const { dir } of taken) console.log(keptLine(dir));
      return;
    }
    const { db, sid } = session;
    const caption = input.str('caption') ?? null;
    const ids: number[] = [];
    for (const { result } of taken) {
      ids.push(...(await publishShots(db, sid, result, caption, section, several)));
    }
    attachEvidence(db, records, ids);
    printView(sid);
    hintGaps(db, sid, ids);
  } finally {
    if (!dryRun) for (const { dir } of taken) rmSync(dir, { recursive: true, force: true });
  }
}

const nonEmpty = (path: string) => isFile(path) && statSync(path).size > 0;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
const chaptersText = (n: number) => `${n} chapter${n === 1 ? '' : 's'}`;

/** ffmpeg turns the raw recording into the stored video: cut, cropped, the band added. */
const converts = (input: Input) => Bun.which('ffmpeg') !== null && !input.flag('raw');

/** The band's colour, the strip capture/band.mjs draws on (BAND_COLOR there). */
const BAND_COLOR = '0x1c1c1e';
const even = (n: number) => n - (n % 2);

/**
 * ffmpeg's arguments for the stored video: the lead-in cut, the crop, then the
 * band, a strip as tall as the band's images padded above the page, each image
 * laid over it for its own stretch of time. One pass, as the plain conversion.
 */
export function convertArgs(
  video: string,
  out: string,
  how: {
    lead: number;
    crop: Rect | null;
    band: Band | null;
    viewport: { width: number; height: number } | null;
    /** Seconds the run lasted: the browser goes on recording while it draws the band. */
    seconds?: number | null;
  },
): string[] {
  const { lead, crop, band, viewport, seconds } = how;
  const args = ['-ss', lead.toFixed(2), '-i', video];
  const page: string[] = [];
  if (crop) page.push(`crop=${even(crop.w)}:${even(crop.h)}:${crop.x}:${crop.y}`);
  const pageHeight = crop ? even(crop.h) : viewport ? even(viewport.height) : null;
  if (band && pageHeight !== null) {
    page.push(`pad=${band.width}:${pageHeight + band.height}:0:${band.height}:color=${BAND_COLOR}`);
    const images = [...new Set(band.segments.map((s) => s.image))];
    for (const image of images) args.push('-i', image);
    const graph = [`[0:v]${page.join(',')}[v0]`];
    let n = 0;
    for (const segment of band.segments) {
      const from = Math.max(0, segment.start - lead).toFixed(3);
      const to = segment.end === null ? null : segment.end - lead;
      if (to !== null && to <= 0) continue;
      const when = to === null ? `gte(t,${from})` : `between(t,${from},${to.toFixed(3)})`;
      const input = images.indexOf(segment.image) + 1;
      graph.push(`[v${n}][${input}:v]overlay=0:0:enable='${when}'[v${n + 1}]`);
      n++;
    }
    args.push('-filter_complex', graph.join(';'), '-map', `[v${n}]`);
  } else if (page.length > 0) {
    args.push('-vf', page.join(','));
  }
  if (seconds && seconds > lead) args.push('-t', (seconds - lead).toFixed(2));
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  args.push('-movflags', '+faststart', '-an', out);
  return args;
}

interface Finished {
  path: string;
  lead: number;
  crop: Rect | null;
  band: Band | null;
}

/** The video to publish: converted by ffmpeg when it can be, else the raw webm as it is. */
async function finishVideo(
  input: Input,
  result: CaptureResult,
  video: string,
  dir: string,
): Promise<Finished> {
  const cropArg = input.str('crop');
  const crop = cropArg ? parseRect(cropArg) : result.crop;
  if (!converts(input)) {
    if (crop || input.str('crop-selector')) warn('cropping needs ffmpeg; publishing uncropped');
    return { path: video, lead: 0, crop: null, band: null };
  }
  const lead = input.flag('keep-lead') ? 0 : result.lead;
  const out = join(dir, 'video.mp4');
  const band = result.band;
  const how = { lead, crop, band, viewport: result.viewport, seconds: result.seconds };
  if ((await ffmpeg(convertArgs(video, out, how), TRANSCODE_MS)) && nonEmpty(out)) {
    for (const cut of band?.cut ?? []) {
      warn(`subtitle cut to fit the band (keep subtitles under about 90 characters): ${cut}`);
    }
    return { path: out, lead, crop, band };
  }
  warn('ffmpeg could not convert the video; keeping the raw webm');
  return { path: video, lead: 0, crop: null, band: null };
}

/** --dry-run of record: the video as it would be published, kept with the other captures. */
function dryRunRecord(input: Input, result: CaptureResult, made: Finished, dir: string): void {
  const { lead, crop } = made;
  const parts: string[] = [];
  if (result.seconds === null) parts.push('length unknown');
  else if (lead > 0) {
    parts.push(
      `about ${round1(result.seconds - lead)} s once the ${round1(lead)} s lead-in is cut`,
    );
  } else parts.push(`about ${round1(result.seconds)} s`);
  if (crop) parts.push(`cropped to ${crop.w}x${crop.h}`);
  if (result.chapters.length > 0) parts.push(chaptersText(result.chapters.length));
  const section = input.str('section') ?? null;
  wouldAdd('video', input.str('title') ?? '', section, parts.join(', '), made.path);
  dryRunShots(result, section);
  console.log(keptLine(dir));
}

async function record(input: Input): Promise<void> {
  const dryRun = input.flag('dry-run');
  const session = dryRun ? null : openSession(input);
  const records = recordsFor(session, input);
  const { dir, result } = await capture('record', input);
  try {
    if (!result.ok) {
      if (!session) {
        die(`recording failed, nothing published\n${failureText(result)}\n${keptLine(dir)}`, 1);
      }
      let kept: string | null = null;
      if (result.video && isFile(result.video)) {
        kept = join(tmpdir(), `vitrine-failed-${session.sid.slice(0, 8)}.webm`);
        copyFileSync(result.video, kept);
      }
      const where = kept ? ` (video up to the failure: ${kept})` : '';
      die(`recording failed, nothing published${where}\n${failureText(result)}`, 1);
    }
    const video = result.video;
    if (!video || !isFile(video)) die('recording produced no video', 1);
    const made = await finishVideo(input, result, video, dir);
    if (!session) {
      dryRunRecord(input, result, made, dir);
      return;
    }
    const { db, sid } = session;
    const { lead, crop } = made;
    const final = made.path;
    const chapters = result.chapters.map((c) => ({
      t: round2(Math.max(0, c.t - lead)),
      label: c.label,
    }));
    const meta: ItemMeta = {
      duration: await videoDuration(final),
      chapters,
      crop,
      viewport: result.viewport,
      band: made.band?.height ?? null,
      url: pageUrl(input),
      browser: result.browser,
    };
    const title = input.str('title');
    const section = input.str('section') ?? null;
    const id = await addItem(db, sid, {
      kind: 'video',
      title,
      caption: input.str('caption') ?? null,
      section,
      src: final,
      meta,
    });
    let detail = meta.duration ? `${meta.duration} s` : 'length unknown';
    if (crop) detail += `, cropped to ${crop.w}x${crop.h}`;
    if (chapters.length > 0) detail += `, ${chaptersText(chapters.length)}`;
    printAdded(id, 'video', title, detail);
    const ids = [id, ...(await publishShots(db, sid, result, null, section))];
    attachEvidence(db, records, ids);
    printView(sid);
    hintGaps(db, sid, ids);
  } finally {
    if (!dryRun) rmSync(dir, { recursive: true, force: true });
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
    name: 'profile',
    type: 'string',
    metavar: 'DIR',
    help:
      'keep the browser profile (login, cookies, local storage) in DIR between runs; one ' +
      'browser at a time per folder',
  },
  {
    name: 'storage-state',
    type: 'string',
    metavar: 'FILE',
    help: 'Playwright storage state JSON, to start logged in (not with --profile)',
  },
  {
    name: 'nav-timeout',
    type: 'int',
    metavar: 'SECONDS',
    default: 45,
    help:
      'how long a page load may take, for --url and page.goto in the script (default 45); ' +
      'raise it for a dev server that compiles a page on its first visit',
  },
  {
    name: 'action-timeout',
    type: 'int',
    metavar: 'SECONDS',
    default: 15,
    help: 'how long a click, fill or wait may take (default 15)',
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
    help: 'give up on the whole run after this many seconds (default 180, or --nav-timeout + 120)',
  },
  {
    name: 'dry-run',
    type: 'boolean',
    help:
      'run everything but publish nothing: keep the captures in a temp folder and print what ' +
      'would have been published',
  },
  {
    name: 'read-only',
    type: 'boolean',
    help:
      'abort every request that is not GET, HEAD or OPTIONS during the capture, and list them ' +
      '(method and path) after the run: for recording against a shared or live environment',
  },
  { name: 'headed', type: 'boolean', help: 'show the browser window' },
  FOR,
];

const SCRIPT_HELP =
  'the page to open (a web address, as --url), or a module exporting default async ({ page, ' +
  'context, browser, step, shot, pause, callout }) => {}, and optionally setup({ page, ' +
  'context }), run before --url opens';

/** How a QA script becomes the capture script; shown by both commands. */
const QA_SCRIPT =
  'A QA script can be the capture script. Its console.log lines print here, so it can report ' +
  'its own measurements; page.route() blocks or stubs requests, and setup() sets routes that ' +
  'must catch the first load of --url. Iterate with --dry-run, then run the same command ' +
  'without it to publish. --profile keeps a login done by the script for the next run.';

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
      '--widths 1440,400 takes the same shot at each width, in a run of its own (the script ' +
        'runs once per width), and publishes them as one set: a section named by the title, ' +
        'the widths side by side on the page. When one width fails, none is published.',
      QA_SCRIPT,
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
      {
        name: 'widths',
        type: 'string',
        metavar: 'W,W',
        help:
          `window widths to take it at, such as 1440,400 (at most ${WIDTHS_MAX}, ${WIDTH_MIN} to ` +
          `${WIDTH_MAX}); the height stays --viewport's`,
      },
      { name: 'scale', type: 'int', default: 2, help: 'device pixel ratio (default 2)' },
    ],
    examples: [
      'vitrine shot --url http://localhost:3000/cart/42 -t "Cart overview"',
      'vitrine shot --url http://localhost:3000 -t "Home page" --selector header',
      'vitrine shot http://localhost:3000/cart/42 -t "Cart overview" --widths 1440,400',
      'vitrine shot --url http://localhost:3000/cart/42 -t "Before: total" --section Before',
      'vitrine shot open-dialog.mjs --url http://localhost:3000/cart/42 -t "Upgrade dialog"',
      'vitrine shot qa.mjs --url http://localhost:3000/cart/42 -t "Cart on a phone" ' +
        '--viewport 390x844 --profile /tmp/qa-profile --nav-timeout 180 --dry-run',
    ],
    run: shot,
  },
  {
    name: 'record',
    group: 'publish',
    summary: 'Record a video in a headless browser and attach it',
    details: [
      'Opens --url, then runs the script; without a script the page is recorded for --seconds. ' +
        'In the script, step(text) puts a subtitle in the band above the page and marks a ' +
        'chapter, callout(target, text, { title, around, zoom, tone, placement, hold }) dims the ' +
        'page around one element or a list of them and shows a card about them (a small spot ' +
        'magnified in a close-up, its targets outlined), shot(title, { selector, fullPage, ' +
        'caption }) publishes a screenshot taken at that moment, and pause(ms) holds the frame.',
      'The recorder shows what the script does by itself: a pointer that glides to each ' +
        'click, hover and drag (every action waits --pace for it), a ripple where a press lands (a ' +
        'double ring for a double-click, amber for a right-click), the target outlined, a ring ' +
        'around a field being typed into, and key caps for Enter, Escape, Tab, arrows and ' +
        'shortcuts. None of it can take a click, and screenshots leave it out.',
      QA_SCRIPT,
      'With ffmpeg the blank lead-in is cut, --crop/--crop-selector are applied, the band is ' +
        'added and the video is stored as MP4, in a dry run too. Without ffmpeg, or with --raw ' +
        'or --no-band, the subtitles are drawn over the bottom of the page instead. Success ' +
        'prints the length, crop and chapter count. A script error publishes nothing and keeps ' +
        'the video up to the failure in the temp folder.',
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
      {
        name: 'pace',
        type: 'int',
        metavar: 'MS',
        default: 450,
        help:
          'how long the pointer takes to reach each target and stays on it before the action ' +
          '(default 450); 0 moves it at once and adds no wait',
      },
      { name: 'no-pointer', type: 'boolean', help: 'draw no pointer, and add no wait for it' },
      { name: 'no-cursor', type: 'boolean', help: 'the older name of --no-pointer' },
      {
        name: 'no-marks',
        type: 'boolean',
        help: 'no press ripples, target outlines, typing rings or key caps',
      },
      {
        name: 'no-band',
        type: 'boolean',
        help: 'no band above the page: the video is the page size, subtitles over its bottom',
      },
      { name: 'keep-lead', type: 'boolean', help: 'keep the blank page-load lead-in' },
      { name: 'raw', type: 'boolean', help: "keep Playwright's webm, skip ffmpeg" },
    ],
    examples: [
      'vitrine record flow.mjs --url http://localhost:3000/cart/42 -t "Removing a coupon"',
      'vitrine record --url http://localhost:3000 --seconds 5 -t "Home page loading"',
      'vitrine record fix.mjs --url http://localhost:3000 -t "After: save works" --section After',
      'vitrine record qa.mjs --url http://localhost:3000/cart/42 -t "Removing a coupon" ' +
        '--profile /tmp/qa-profile --dry-run',
    ],
    run: record,
  },
];
