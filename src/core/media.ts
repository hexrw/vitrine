// Thin wrappers around ffmpeg and ffprobe. Each answers null when the tool is
// missing or fails, and never throws: media extras are nice to have, never
// a reason for a publish to fail.
import { existsSync, statSync } from 'node:fs';

const TIMEOUT_MS = 120_000;

function run(cmd: string[], timeout = TIMEOUT_MS): string | null {
  const tool = cmd[0];
  if (!tool || Bun.which(tool) === null) return null;
  try {
    const proc = Bun.spawnSync({ cmd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout });
    return proc.exitCode === 0 ? proc.stdout.toString() : null;
  } catch {
    return null;
  }
}

/** Runs ffmpeg gently (lower priority, two threads). False when it is missing or fails. */
export function ffmpeg(args: string[], timeout = TIMEOUT_MS): boolean {
  if (Bun.which('ffmpeg') === null) return false;
  const cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-threads', '2', ...args];
  return run(Bun.which('nice') ? ['nice', '-n', '10', ...cmd] : cmd, timeout) !== null;
}

function written(path: string): string | null {
  try {
    return existsSync(path) && statSync(path).size > 0 ? path : null;
  } catch {
    return null;
  }
}

export interface Size {
  width: number;
  height: number;
}

export function imageSize(path: string): Size | null {
  const out = run([
    'ffprobe',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0:s=x',
    path,
  ]);
  const match = out ? /^(\d+)x(\d+)/.exec(out.trim()) : null;
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Length in seconds, to two decimals. */
export function videoDuration(path: string): number | null {
  const out = run([
    'ffprobe',
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    path,
  ]);
  const seconds = out ? Number.parseFloat(out.trim()) : Number.NaN;
  return Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : null;
}

/** A JPEG of the video's last second (the end state), at most 960 px wide. */
export function videoPoster(video: string, out: string): string | null {
  const scale = "scale='min(960,iw)':-2";
  if (ffmpeg(['-sseof', '-1', '-i', video, '-frames:v', '1', '-vf', scale, out]) && written(out)) {
    return out;
  }
  if (ffmpeg(['-i', video, '-frames:v', '1', '-vf', scale, out]) && written(out)) return out;
  return null;
}

/**
 * A small JPEG for grids and board covers: the top of the image, cut so it is
 * at most 1.25 times as tall as it is wide, then at most 800 px wide.
 * Transparent pixels come out white, as a browser shows them on the page.
 */
export function imageThumbnail(image: string, out: string): string | null {
  const filter = [
    "format=rgba,crop=iw:'min(ih,trunc(iw*1.25))':0:0,scale='min(800,trunc(iw/2)*2)':-2,split[a][b]",
    '[a]lutrgb=r=255:g=255:b=255:a=255[white]',
    '[white][b]overlay=format=auto',
  ].join(';');
  const ok = ffmpeg(['-i', image, '-frames:v', '1', '-filter_complex', filter, '-q:v', '4', out]);
  return ok ? written(out) : null;
}

/**
 * The size imageThumbnail makes of an image this size: its top, at most 1.25
 * times as tall as wide, scaled to at most 800 px wide (an even width) with
 * the height ffmpeg's scale=-2 works out.
 */
export function thumbnailSize(width: number, height: number): Size {
  const cropped = Math.min(height, Math.trunc(width * 1.25));
  const w = Math.min(800, Math.trunc(width / 2) * 2);
  return { width: w, height: Math.round((w * cropped) / (width * 2)) * 2 };
}
