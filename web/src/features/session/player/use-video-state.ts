import { useSyncExternalStore } from 'react';

/** What the controls show, read from the element itself so a re-created player picks it up. */
export interface VideoState {
  paused: boolean;
  ended: boolean;
  /** Seconds, as of the last timeupdate (the scrubber animates between them by itself). */
  time: number;
  /** Seconds, once the element knows. */
  duration: number | null;
  rate: number;
  /** How far the video has loaded, in seconds, from where it is. */
  buffered: number;
  waiting: boolean;
  /** It has played or moved at least once, so the poster's big play button goes. */
  started: boolean;
  pip: boolean;
  failed: boolean;
}

const EVENTS = [
  'play',
  'pause',
  'playing',
  'waiting',
  'seeking',
  'seeked',
  'timeupdate',
  'durationchange',
  'loadedmetadata',
  'ratechange',
  'progress',
  'ended',
  'emptied',
  'error',
  'enterpictureinpicture',
  'leavepictureinpicture',
] as const;

const snapshots = new WeakMap<HTMLVideoElement, VideoState>();

function bufferedAhead(video: HTMLVideoElement): number {
  const t = video.currentTime;
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= t + 0.1 && video.buffered.end(i) >= t) {
      return video.buffered.end(i);
    }
  }
  return t;
}

function read(video: HTMLVideoElement): VideoState {
  return {
    paused: video.paused,
    ended: video.ended,
    time: video.currentTime,
    duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
    rate: video.playbackRate,
    buffered: bufferedAhead(video),
    waiting: !video.paused && video.readyState < 3,
    started: video.played.length > 0 || video.currentTime > 0,
    pip: document.pictureInPictureElement === video,
    failed: video.error !== null,
  };
}

function same(a: VideoState, b: VideoState): boolean {
  return (Object.keys(a) as (keyof VideoState)[]).every((key) => a[key] === b[key]);
}

/**
 * The state as of the element's last event. It is only re-read on an event,
 * never on render: the clock moves between renders while playing, and a
 * snapshot that changed on every read would make React render forever.
 */
function snapshot(video: HTMLVideoElement): VideoState {
  const known = snapshots.get(video);
  if (known) return known;
  const first = read(video);
  snapshots.set(video, first);
  return first;
}

/** Re-reads the element; true when anything the controls show changed. */
function refresh(video: HTMLVideoElement): boolean {
  const next = read(video);
  const old = snapshots.get(video);
  if (old && same(old, next)) return false;
  snapshots.set(video, next);
  return true;
}

/** The element's state, kept current by its own events. */
export function useVideoState(video: HTMLVideoElement): VideoState {
  return useSyncExternalStore(
    (listener) => {
      const onEvent = () => {
        if (refresh(video)) listener();
      };
      for (const name of EVENTS) video.addEventListener(name, onEvent);
      // Anything that happened between the first render and now.
      onEvent();
      return () => {
        for (const name of EVENTS) video.removeEventListener(name, onEvent);
      };
    },
    () => snapshot(video),
  );
}
