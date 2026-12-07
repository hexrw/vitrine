// Thin wrappers around ffmpeg and ffprobe. Each answers null when the tool is
// missing or fails, and never throws: media extras are nice to have, never
// a reason for a publish to fail. Each run is an awaited child with a deadline.
import { existsSync, statSync } from 'node:fs';
import { runCommand } from './run.ts';

const TIMEOUT_MS = 120_000;

/** The deadline of each ffmpeg or ffprobe run: $VITRINE_MEDIA_TIMEOUT_MS when set, else `fallback`. */
function deadline(fallback: number): number {
  const set = Number(process.env.VITRINE_MEDIA_TIMEOUT_MS);
  return Number.isFinite(set) && set > 0 ? set : fallback;
}

/** A tool on the PATH this process has now (the one the commands below run with). */
const which = (tool: string) => Bun.which(tool, { PATH: process.env.PATH });

/** The command's output; null when it is missing, fails or is stopped at its deadline. */
async function run(cmd: string[], timeout = TIMEOUT_MS): Promise<string | null> {
  const tool = cmd[0];
  if (!tool || which(tool) === null) return null;
  const ran = await runCommand(cmd, {
    timeoutMs: deadline(timeout),
    env: process.env,
    stderr: 'ignore',
  });
  return ran.code === 0 ? ran.out : null;
}

/** Runs ffmpeg gently (lower priority, two threads). False when it is missing or fails. */
export async function ffmpeg(args: string[], timeout = TIMEOUT_MS): Promise<boolean> {
  if (which('ffmpeg') === null) return false;
  const cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-threads', '2', ...args];
  return (await run(which('nice') ? ['nice', '-n', '10', ...cmd] : cmd, timeout)) !== null;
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

export async function imageSize(path: string): Promise<Size | null> {
  const out = await run([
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
export async function videoDuration(path: string): Promise<number | null> {
  const out = await run([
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
export async function videoPoster(video: string, out: string): Promise<string | null> {
  const scale = "scale='min(960,iw)':-2";
  const last = ['-sseof', '-1', '-i', video, '-frames:v', '1', '-vf', scale, out];
  if ((await ffmpeg(last)) && written(out)) return out;
  if ((await ffmpeg(['-i', video, '-frames:v', '1', '-vf', scale, out])) && written(out))
    return out;
  return null;
}

/**
 * A small JPEG for grids and board covers: the top of the image, cut so it is
 * at most 1.25 times as tall as it is wide, then at most 800 px wide.
 * Transparent pixels come out white, as a browser shows them on the page.
 */
export async function imageThumbnail(image: string, out: string): Promise<string | null> {
  const filter = [
    "format=rgba,crop=iw:'min(ih,trunc(iw*1.25))':0:0,scale='min(800,trunc(iw/2)*2)':-2,split[a][b]",
    '[a]lutrgb=r=255:g=255:b=255:a=255[white]',
    '[white][b]overlay=format=auto',
  ].join(';');
  const ok = await ffmpeg([
    '-i',
    image,
    '-frames:v',
    '1',
    '-filter_complex',
    filter,
    '-q:v',
    '4',
    out,
  ]);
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
