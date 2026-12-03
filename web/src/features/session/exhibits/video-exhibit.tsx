import type { Item } from '@shared/types';
import { useRef, useState } from 'react';
import { fileUrl, isHttpUrl } from '@/lib/files';
import { clock } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Placard } from '../placard';
import { ExhibitFigure, Glass } from './frame';

function knownRatio(item: Item): number | null {
  const { crop, viewport } = item.meta;
  if (crop && crop.w > 0 && crop.h > 0) return crop.w / crop.h;
  if (viewport && viewport.width > 0 && viewport.height > 0)
    return viewport.width / viewport.height;
  if (item.width && item.height) return item.width / item.height;
  return null;
}

/** A cropped recording is shown larger than its pixels; a full page at its own width. */
function maxWidth(item: Item): number | undefined {
  const { crop, viewport } = item.meta;
  const width = crop?.w ?? viewport?.width;
  return width ? Math.max(420, Math.round(width * (crop ? 1.5 : 1))) : undefined;
}

export function VideoExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const chapters = item.meta.chapters ?? [];
  const [active, setActive] = useState(-1);
  const known = knownRatio(item);
  const [measured, setMeasured] = useState<number | null>(null);
  const ratio = known ?? measured ?? 16 / 10;
  const src = item.objectKey ? fileUrl(item.objectKey) : undefined;
  const poster = item.posterKey ? fileUrl(item.posterKey) : undefined;

  const onTimeUpdate = () => {
    const time = ref.current?.currentTime ?? 0;
    let current = -1;
    chapters.forEach((chapter, i) => {
      if (chapter.t <= time + 0.05) current = i;
    });
    setActive(current);
  };

  const seek = (t: number) => {
    const video = ref.current;
    if (!video) return;
    video.currentTime = t;
    video.play().catch(() => {
      // Playback can be refused or interrupted; the position is set either way.
    });
  };

  const duration = item.meta.duration;
  const source = item.meta.url;
  const width = maxWidth(item);

  return (
    <ExhibitFigure
      item={item}
      hidden={hidden}
      // The placard and chapters keep to the video's width.
      className="w-fit max-w-full"
      style={width ? { maxWidth: width } : undefined}
    >
      <Glass className="w-fit max-w-full bg-stage">
        {/* biome-ignore lint/a11y/useMediaCaption: screen recordings have no speech to caption */}
        <video
          ref={ref}
          src={src}
          poster={poster}
          controls
          playsInline
          preload={poster && known ? 'none' : 'metadata'}
          className="block max-w-full bg-black"
          style={{ aspectRatio: ratio, width: `min(100vw, calc(72vh * ${ratio}))` }}
          onTimeUpdate={chapters.length > 0 ? onTimeUpdate : undefined}
          onLoadedMetadata={(event) => {
            const { videoWidth, videoHeight } = event.currentTarget;
            if (!known && videoWidth > 0 && videoHeight > 0) setMeasured(videoWidth / videoHeight);
          }}
          aria-label={item.title ?? 'Video'}
        />
      </Glass>
      {chapters.length > 0 && (
        <ol className="flex flex-wrap gap-1.5 pt-2.5" aria-label="Chapters">
          {chapters.map((chapter, i) => (
            <li key={`${chapter.t}-${chapter.label}`}>
              <button
                type="button"
                aria-current={i === active ? 'step' : undefined}
                onClick={() => seek(chapter.t)}
                className={cn(
                  'inline-flex items-baseline rounded-md border px-2.5 py-1 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  i === active && 'border-link bg-link/5 text-link hover:bg-link/10',
                )}
              >
                <span
                  className={cn(
                    'mr-2 text-xs tabular-nums',
                    i === active ? 'text-inherit' : 'text-muted-foreground',
                  )}
                >
                  {clock(chapter.t)}
                </span>
                {chapter.label}
              </button>
            </li>
          ))}
        </ol>
      )}
      <Placard
        item={item}
        fine={
          <>
            <span>{duration ? `Video, ${clock(duration)}` : 'Video'}</span>
            {isHttpUrl(source) && (
              <a href={source} target="_blank" rel="noopener noreferrer" className="break-all">
                {source}
              </a>
            )}
            {src && (
              <a href={src} target="_blank" rel="noopener">
                Open file
              </a>
            )}
          </>
        }
      />
    </ExhibitFigure>
  );
}
