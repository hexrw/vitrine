import type { Item } from '@shared/types';
import { dimensions } from '@/lib/format';
import { shotSources, type TileFit, tileView } from '@/lib/shots';
import { cn } from '@/lib/utils';
import { useExhibitContext } from '../exhibit-context';
import { Placard } from '../placard';
import { ExhibitFigure } from './frame';

/** How the picture sits in the tile's frame (see tileView). */
const FIT: Record<TileFit, string> = {
  fill: 'size-full object-cover object-top',
  page: 'size-full object-cover object-top',
  center: 'h-auto max-h-full w-auto max-w-full self-center object-contain',
  column: 'h-auto w-auto max-w-full',
};

/**
 * A screenshot on the wall. Every tile in a section has the same frame, so the
 * wall is a regular grid: a desktop shot fills it, a page shows its top, a
 * phone screen or a small crop sits whole in the middle at its own size.
 */
export function ImageExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const { openShot } = useExhibitContext();
  const view = tileView(item);
  const sources = shotSources(item);
  const name = item.title || 'Screenshot';
  const dims = dimensions(item.width, item.height);
  return (
    <ExhibitFigure item={item} hidden={hidden} className="tile">
      <button
        type="button"
        data-shot={item.id}
        aria-label={`Enlarge: ${name}`}
        onClick={() => openShot(item.id)}
        className="press relative grid aspect-[16/10] w-full cursor-zoom-in justify-items-center overflow-hidden rounded-xl bg-muted p-0 shadow-card outline-none ring-1 ring-black/[0.06] hover:shadow-lift focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:ring-white/[0.08]"
      >
        {sources ? (
          <img
            loading="lazy"
            decoding="async"
            sizes={sources.srcSet ? 'auto, 480px' : undefined}
            srcSet={sources.srcSet}
            src={sources.src}
            alt={name}
            width={item.width ?? undefined}
            height={item.height ?? undefined}
            className={cn('block min-h-0 min-w-0', FIT[view.fit])}
          />
        ) : (
          <span className="self-center text-muted-foreground text-sm">The file is missing</span>
        )}
        {view.fullPage && (
          <span
            aria-hidden="true"
            className="glass-media absolute right-2 bottom-2 rounded-full px-2 py-0.5 font-medium text-[11px]"
          >
            Full page
          </span>
        )}
      </button>
      <Placard
        item={item}
        compact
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
