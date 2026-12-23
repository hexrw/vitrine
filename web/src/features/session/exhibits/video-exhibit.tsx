import type { Item } from '@shared/types';
import { useState } from 'react';
import { OutLink } from '@/components/out-link';
import { fileUrl, isHttpUrl } from '@/lib/files';
import { clock } from '@/lib/format';
import { Placard } from '../placard';
import { VideoPlayer } from '../player/video-player';
import { ExhibitFigure } from './frame';

export function knownRatio(item: Item): number | null {
  const { crop, viewport } = item.meta;
  // A recording's subtitle band sits above the page: the video is that much taller.
  const band = item.meta.band ?? 0;
  if (crop && crop.w > 0 && crop.h > 0) return crop.w / (crop.h + band);
  if (viewport && viewport.width > 0 && viewport.height > 0)
    return viewport.width / (viewport.height + band);
  if (item.width && item.height) return item.width / item.height;
  return null;
}

/** A cropped recording is shown larger than its pixels; a full page at its own width. */
export function maxWidth(item: Item): number | undefined {
  const { crop, viewport } = item.meta;
  const width = crop?.w ?? viewport?.width;
  return width ? Math.max(420, Math.round(width * (crop ? 1.5 : 1))) : undefined;
}

export function VideoExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const known = knownRatio(item);
  const [measured, setMeasured] = useState<number | null>(null);
  const ratio = known ?? measured ?? 16 / 10;
  const src = item.objectKey ? fileUrl(item.objectKey) : undefined;
  // With a poster and a known shape there is nothing to fetch until play: a page of videos loads none.
  const preload = item.posterKey && known ? 'none' : 'metadata';
  const duration = item.meta.duration;
  const source = item.meta.url;
  const width = maxWidth(item);

  return (
    // The figure fills its cell on the wall (two columns) and is the size the video reads (cqw);
    // the bar, chapters and placard keep to the video's width.
    <ExhibitFigure item={item} hidden={hidden} className="@container w-full">
      <VideoPlayer
        item={item}
        ratio={ratio}
        maxWidth={width}
        preload={preload}
        onMeasured={(next) => {
          if (!known) setMeasured(next);
        }}
      />
      <Placard
        item={item}
        className="w-0 min-w-full"
        fine={
          <>
            <span>{duration ? `Video, ${clock(duration)}` : 'Video'}</span>
            {isHttpUrl(source) && (
              <OutLink url={source} className="break-all">
                {source}
              </OutLink>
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
