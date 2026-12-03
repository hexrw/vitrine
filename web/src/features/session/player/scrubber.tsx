import type { Chapter } from '@shared/types';
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { chapterAt, markers, playerClock, timeAt } from '@/lib/playback';
import { cn } from '@/lib/utils';

/** Writes how far the video has played (0 to 1) where the scrubber's fill and thumb read it. */
export function setPlayed(el: HTMLElement | null, time: number, length: number | null): void {
  if (!el) return;
  const fraction = length && length > 0 ? Math.min(1, Math.max(0, time / length)) : 0;
  el.style.setProperty('--played', String(fraction));
}

const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/**
 * The scrubber: drag or click to seek, chapter starts cut into the track, and
 * a bubble over the pointer with the time, the chapter there and, on a desktop,
 * the frame (from a second, muted copy of the video made on first hover).
 */
export function Scrubber({
  scrubRef,
  video,
  time,
  length,
  buffered,
  chapters,
  ratio,
  src,
  onSeek,
}: {
  scrubRef: RefObject<HTMLDivElement | null>;
  video: HTMLVideoElement;
  time: number;
  length: number | null;
  buffered: number;
  chapters: readonly Chapter[];
  ratio: number;
  src: string | undefined;
  onSeek: (time: number) => void;
}) {
  const drag = useRef<{ resume: boolean } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const marks = markers(chapters, length);
  const here = chapters[chapterAt(chapters, time)];

  const fractionAt = (clientX: number) => {
    const rect = scrubRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const seekTo = (fraction: number) => {
    if (!length) return;
    setPlayed(scrubRef.current, fraction * length, length);
    onSeek(timeAt(fraction, length));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !length) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { resume: !video.paused && !video.ended };
    setDragging(true);
    video.pause();
    const fraction = fractionAt(event.clientX);
    setHover(fraction);
    seekTo(fraction);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const fraction = fractionAt(event.clientX);
    if (drag.current) seekTo(fraction);
    if (drag.current || event.pointerType === 'mouse') {
      setHover(fraction);
      if (!previewing && src && event.pointerType === 'mouse' && finePointer()) setPreviewing(true);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const was = drag.current;
    drag.current = null;
    setDragging(false);
    if (was?.resume) {
      video.play().catch(() => {
        // Playback can be refused; the position is set either way.
      });
    }
    if (event.pointerType !== 'mouse') setHover(null);
  };

  const hoverTime = hover !== null && length ? timeAt(hover, length) : null;
  const hoverChapter = hoverTime !== null ? chapters[chapterAt(chapters, hoverTime)] : undefined;
  const wide = previewing || hoverChapter !== undefined;
  const half = wide ? '5rem' : '1.75rem';
  const lengthText = length ? playerClock(length, length) : 'unknown';

  return (
    <div
      ref={scrubRef}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(length ?? 0)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${playerClock(time, length)} of ${lengthText}${here ? `, ${here.label}` : ''}`}
      aria-keyshortcuts="ArrowLeft ArrowRight J L Home End"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        if (!drag.current) setHover(null);
      }}
      className="group/scrub relative flex h-6 cursor-pointer touch-none select-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/80"
    >
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] duration-[var(--duration-press)] ease-out-soft group-hover/scrub:h-1.5 group-focus-visible/scrub:h-1.5">
        <div
          className="absolute inset-y-0 left-0 bg-white/25"
          style={{ width: `${length ? Math.min(100, (buffered / length) * 100) : 0}%` }}
        />
        <div
          className="absolute inset-0 origin-left bg-white"
          style={{ transform: 'scaleX(var(--played, 0))' }}
        />
        {marks.map((mark) => (
          <span
            key={mark.index}
            aria-hidden="true"
            className="absolute inset-y-0 w-[3px] -translate-x-1/2 bg-black/75"
            style={{ left: `${mark.at * 100}%` }}
          />
        ))}
      </div>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.4)] transition-transform duration-[var(--duration-press)] ease-out-soft group-hover/scrub:scale-100 group-focus-visible/scrub:scale-100',
          dragging && 'scale-100',
        )}
        style={{ left: 'calc(var(--played, 0) * 100%)' }}
      />
      {(previewing || hoverTime !== null) && (
        <div
          aria-hidden="true"
          hidden={hoverTime === null}
          className={cn(
            'glass-media pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 overflow-hidden rounded-xl text-center',
            wide ? 'w-40' : 'w-14',
          )}
          style={{ left: `clamp(${half}, ${(hover ?? 0) * 100}%, calc(100% - ${half}))` }}
        >
          {previewing && src && <PreviewFrame src={src} time={hoverTime ?? 0} ratio={ratio} />}
          <p className="px-2 py-1 text-[11px] leading-4">
            <span className="font-semibold tabular-nums">
              {hoverTime !== null ? playerClock(hoverTime, length) : ''}
            </span>
            {hoverChapter && (
              <span className="block truncate text-stage-muted">{hoverChapter.label}</span>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

/** The frame at a time, from a muted copy of the video that seeks one step at a time. */
function PreviewFrame({ src, time, ratio }: { src: string; time: number; ratio: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const want = useRef(time);
  const busy = useRef(false);

  const seek = () => {
    const video = ref.current;
    if (!video || busy.current || video.readyState < 1) return;
    if (Math.abs(video.currentTime - want.current) < 0.05) return;
    busy.current = true;
    video.currentTime = want.current;
  };

  useEffect(() => {
    want.current = time;
    seek();
  });

  return (
    <video
      ref={ref}
      src={src}
      muted
      playsInline
      preload="metadata"
      tabIndex={-1}
      onLoadedMetadata={seek}
      onSeeked={() => {
        busy.current = false;
        seek();
      }}
      className="block w-full bg-black object-contain"
      style={{ aspectRatio: ratio }}
    />
  );
}
