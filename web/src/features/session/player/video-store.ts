// Video elements that outlive the components showing them. A live refresh can re-create an
// exhibit's components (a section appears, the page regroups); the player then takes the same
// element back within the same commit, so a playing video never reloads, pauses or restarts.
import { DEFAULT_FPS, estimateFps, readSpeed } from '@/lib/playback';

const videos = new Map<number, HTMLVideoElement>();
const rates = new WeakMap<HTMLVideoElement, number>();
const SPEED_KEY = 'vitrine.playbackRate';

export function storedSpeed(): number {
  try {
    return readSpeed(localStorage.getItem(SPEED_KEY));
  } catch {
    return 1;
  }
}

export function storeSpeed(rate: number): void {
  try {
    localStorage.setItem(SPEED_KEY, String(rate));
  } catch {
    // Private windows may refuse storage; the speed still applies to this video.
  }
}

/** The one video element for an item, made on first use. */
export function videoFor(id: number): HTMLVideoElement {
  const known = videos.get(id);
  if (known) return known;
  const video = document.createElement('video');
  video.playsInline = true;
  video.className = 'block size-full bg-black object-contain';
  const rate = storedSpeed();
  video.defaultPlaybackRate = rate;
  video.playbackRate = rate;
  videos.set(id, video);
  return video;
}

/** Lets go of an item's element once nothing has taken it back (the page closed, the item went). */
export function releaseVideo(id: number, video: HTMLVideoElement): void {
  setTimeout(() => {
    if (video.isConnected || videos.get(id) !== video) return;
    video.pause();
    videos.delete(id);
    video.removeAttribute('src');
    video.load();
  }, 0);
}

type FrameCallback = (now: number, metadata: { mediaTime: number }) => void;
interface FrameCallbacks {
  requestVideoFrameCallback: (callback: FrameCallback) => number;
}

/** The video's frame rate: measured from the frames shown while it plays, until then 25. */
export function frameRate(video: HTMLVideoElement): number {
  return rates.get(video) ?? DEFAULT_FPS;
}

/** Watches a few dozen frames go by at normal speed and keeps the rate they show. */
export function measureFrameRate(video: HTMLVideoElement): void {
  if (rates.has(video) || !('requestVideoFrameCallback' in video)) return;
  if (video.playbackRate > 1.25) return;
  const frames = video as unknown as FrameCallbacks;
  const gaps: number[] = [];
  let last = -1;
  const onFrame: FrameCallback = (_now, { mediaTime }) => {
    if (last >= 0) gaps.push(mediaTime - last);
    last = mediaTime;
    if (gaps.length >= 24) {
      const fps = estimateFps(gaps);
      if (fps) rates.set(video, fps);
      return;
    }
    if (!video.paused && video.playbackRate <= 1.25) frames.requestVideoFrameCallback(onFrame);
  };
  frames.requestVideoFrameCallback(onFrame);
}
