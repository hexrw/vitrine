import type { Item } from '@shared/types';
import type { CSSProperties } from 'react';
import { dimensions } from '@/lib/format';
import { shotFrame, shotSources } from '@/lib/shots';
import { useExhibitContext } from '../exhibit-context';
import { Placard } from '../placard';
import { ExhibitFigure } from './frame';

/**
 * A screenshot on the wall: its frame keeps the shot's own shape (a long page
 * shows its top), so rows of mixed shots share one height without letterboxing.
 */
export function ImageExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const { openShot } = useExhibitContext();
  const frame = shotFrame(item);
  const sources = shotSources(item);
  const name = item.title || 'Screenshot';
  const dims = dimensions(item.width, item.height);
  // A first guess at the tile's width for choosing a file; the browser measures when it can.
  const guess = Math.min(1400, Math.round(280 * frame.ratio * 1.2));
  return (
    <ExhibitFigure
      item={item}
      hidden={hidden}
      className="tile"
      style={
        {
          '--ratio': frame.ratio,
          ...(item.width ? { '--largest': `${Math.round(item.width * 1.25)}px` } : {}),
        } as CSSProperties
      }
    >
      <button
        type="button"
        data-shot={item.id}
        aria-label={`Enlarge: ${name}`}
        onClick={() => openShot(item.id)}
        className="press block w-full cursor-zoom-in overflow-hidden rounded-xl bg-card p-0 shadow-card outline-none ring-1 ring-black/[0.06] hover:shadow-lift focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:ring-white/[0.08]"
        style={{ aspectRatio: frame.ratio }}
      >
        {sources ? (
          <img
            loading="lazy"
            decoding="async"
            sizes={sources.srcSet ? `auto, ${guess}px` : undefined}
            srcSet={sources.srcSet}
            src={sources.src}
            alt={name}
            width={item.width ?? undefined}
            height={item.height ?? undefined}
            className="block size-full object-cover object-top"
          />
        ) : (
          <span className="grid size-full place-items-center text-muted-foreground text-sm">
            The file is missing
          </span>
        )}
      </button>
      <Placard
        item={item}
        fine={
          <>
            <span>Screenshot</span>
            {dims && <span>{dims}</span>}
          </>
        }
      />
    </ExhibitFigure>
  );
}
