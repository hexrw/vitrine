// The video player's arithmetic: its clock, chapters, frames and speeds.

export interface ChapterMark {
  /** Seconds from the start. */
  t: number;
}

/** The rates the speed control offers, from half speed to three times. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

/** Playwright records at 25 frames a second; the player measures the real rate once it plays. */
export const DEFAULT_FPS = 25;

/** Common frame rates a measurement snaps to. */
const RATES = [12, 15, 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * A position on the player's clock: whole seconds that never round up past the
 * real time, hours once the video runs that long, hundredths when stepping frames.
 */
export function playerClock(seconds: number, length?: number | null, precise = false): string {
  const t = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const hundredths = Math.floor(t * 100 + 1e-6);
  const whole = Math.floor(hundredths / 100);
  const s = String(whole % 60).padStart(2, '0');
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  const hours = h > 0 || (length ?? 0) >= 3600;
  const base = hours ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  return precise ? `${base}.${String(hundredths % 100).padStart(2, '0')}` : base;
}

/** The chapter playing at `time`: the last one started (a seek may land a moment early), -1 before the first. */
export function chapterAt(chapters: readonly ChapterMark[], time: number): number {
  let current = -1;
  chapters.forEach((chapter, i) => {
    if (chapter.t <= time + 0.05) current = i;
  });
  return current;
}

/**
 * Where a frame step lands: the middle of the next or previous frame, where no
 * rounding can show the wrong one, and never outside the video.
 */
export function frameStep(
  time: number,
  fps: number,
  direction: 1 | -1,
  duration: number | null,
): number {
  const frame = Math.floor(time * fps + 1e-6);
  const half = 0.5 / fps;
  const target = (frame + direction) / fps + half;
  const last = duration && duration > 0 ? duration - half : Number.POSITIVE_INFINITY;
  return clamp(target, half, Math.max(half, last));
}

/** A frame rate from the gaps between frames shown: the common rate nearest their median. */
export function estimateFps(gaps: readonly number[]): number | null {
  const valid = gaps.filter((g) => g > 0.002 && g < 0.5).sort((a, b) => a - b);
  if (valid.length < 5) return null;
  const median = valid[Math.floor(valid.length / 2)];
  if (median === undefined) return null;
  const fps = 1 / median;
  const nearest = RATES.reduce((best, rate) =>
    Math.abs(rate - fps) < Math.abs(best - fps) ? rate : best,
  );
  return Math.abs(nearest - fps) / fps < 0.04 ? nearest : Math.round(fps);
}

/** The next speed up or down; the ends stay put. */
export function nextSpeed(rate: number, direction: 1 | -1): number {
  if (direction > 0) return SPEEDS.find((s) => s > rate + 1e-6) ?? SPEEDS[SPEEDS.length - 1] ?? 1;
  return [...SPEEDS].reverse().find((s) => s < rate - 1e-6) ?? SPEEDS[0];
}

/** A remembered speed, or normal speed when there is none or it is not one we offer. */
export function readSpeed(stored: string | null): number {
  const rate = Number(stored);
  return (SPEEDS as readonly number[]).includes(rate) ? rate : 1;
}

export function speedLabel(rate: number): string {
  return `${rate}×`;
}

/** A jump back or forward that stays inside the video. */
export function seekBy(time: number, by: number, duration: number | null): number {
  return clamp(time + by, 0, duration ?? Number.POSITIVE_INFINITY);
}

/** The time at a fraction of the way along the scrubber. */
export function timeAt(fraction: number, duration: number): number {
  return clamp(fraction, 0, 1) * duration;
}

/** Number keys: 1 to 9 jump to that chapter and 0 to the start; without chapters, to tenths of the way. */
export function numberKeyTime(
  digit: number,
  chapters: readonly ChapterMark[],
  duration: number | null,
): number | null {
  if (chapters.length > 0) return digit === 0 ? 0 : (chapters[digit - 1]?.t ?? null);
  return duration ? (duration * digit) / 10 : null;
}

/** Chapter starts as fractions along the scrubber; one at the very start marks nothing. */
export function markers(
  chapters: readonly ChapterMark[],
  duration: number | null,
): { index: number; at: number }[] {
  if (!duration || duration <= 0) return [];
  return chapters.flatMap((chapter, index) =>
    chapter.t > 0 && chapter.t < duration
      ? [{ index, at: Math.round((chapter.t / duration) * 1e6) / 1e6 }]
      : [],
  );
}
